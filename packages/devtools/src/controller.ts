import {
    DEBUG_PROTOCOL_VERSION,
    isDebugApi,
    isProtocolVersionSupported,
    type DataPath,
    type DebugEventDto,
    type DebugFieldDto,
    type DebugGraphEdgeDto,
    type DebugGraphNodeDto,
    type DebugSession,
    type DebugSnapshotDto,
    type DevtoolsConnectionStatus,
    type DevtoolsSource,
    type SchemaPath,
} from "./protocol.js";

export type DevtoolsTab = "state" | "graph" | "timeline" | "notices";

export type FieldFilter =
    | "all"
    | "dirty"
    | "notices"
    | "pending"
    | "conflicts"
    | "hidden"
    | "disabled"
    | "required";

export interface DevtoolsControllerOptions {
    /** DebugSession or DebugApi (`engine.debug`) to inspect. */
    readonly source: DevtoolsSource;
    /** Initial active inspector tab. Defaults to `"state"`. */
    readonly initialTab?: DevtoolsTab;
    /** Maximum events retained in the client timeline buffer. Defaults to `500`. */
    readonly maxClientEvents?: number;
    /** Fields per snapshot page when loading snapshots. Defaults to `100`. */
    readonly pageSize?: number;
    /**
     * Whether `dispose()` should call `session.disconnect()` when a pre-opened
     * `DebugSession` was passed in. Owned sessions created via `DebugApi.connect()`
     * are always disconnected on `dispose()`. Defaults to `false`.
     */
    readonly disconnectOnDispose?: boolean;
}

export interface GraphNodeRelations {
    readonly node: DebugGraphNodeDto;
    readonly upstream: readonly DebugGraphEdgeDto[];
    readonly downstream: readonly DebugGraphEdgeDto[];
}

export interface DevtoolsState {
    readonly status: DevtoolsConnectionStatus;
    readonly protocolVersion: number | null;
    readonly errorMessage: string | null;
    readonly activeTab: DevtoolsTab;
    readonly paused: boolean;
    readonly snapshot: DebugSnapshotDto | null;
    readonly fields: readonly DebugFieldDto[];
    readonly totalFields: number;
    readonly nextFieldCursor: string | null;
    readonly selectedFieldPath: DataPath | null;
    readonly selectedFieldDetail: DebugFieldDto | null;
    readonly fieldSearch: string;
    readonly fieldFilter: FieldFilter;
    readonly graphNodes: readonly DebugGraphNodeDto[];
    readonly graphEdges: readonly DebugGraphEdgeDto[];
    readonly totalGraphNodes: number;
    readonly selectedGraphNode: SchemaPath | null;
    readonly graphSearch: string;
    readonly events: readonly DebugEventDto[];
    readonly droppedEvents: number;
    readonly sequenceGaps: number;
    readonly latestSeq: number;
    readonly eventTypeFilter: string;
    readonly eventSearch: string;
}

export interface DevtoolsController {
    getState(): DevtoolsState;
    subscribe(listener: (state: DevtoolsState) => void): () => void;
    setTab(tab: DevtoolsTab): void;
    setFieldSearch(query: string): void;
    setFieldFilter(filter: FieldFilter): void;
    selectField(path: DataPath | null): void;
    loadMoreFields(): void;
    setGraphSearch(query: string): void;
    selectGraphNode(schemaPath: SchemaPath | null): void;
    jumpToGraphNode(schemaPath: SchemaPath): void;
    getGraphRelations(schemaPath: SchemaPath): GraphNodeRelations | null;
    getEventsForPath(pathOrSchemaPath: string): readonly DebugEventDto[];
    setEventTypeFilter(type: string): void;
    setEventSearch(query: string): void;
    setPaused(paused: boolean): void;
    clearTimeline(): void;
    refresh(): void;
    getFilteredFields(): readonly DebugFieldDto[];
    getFilteredGraphNodes(): readonly DebugGraphNodeDto[];
    getFilteredEvents(): readonly DebugEventDto[];
    getEventTypes(): readonly string[];
    dispose(): void;
}

const DEFAULT_MAX_CLIENT_EVENTS = 500;
const DEFAULT_PAGE_SIZE = 100;

function matchesFieldFilter(
    field: DebugFieldDto,
    filter: FieldFilter,
): boolean {
    switch (filter) {
        case "all":
            return true;
        case "dirty":
            return field.dirty;
        case "notices":
            return field.noticeCount > 0;
        case "pending":
            return field.pending || field.validating;
        case "conflicts":
            return field.hasConflict;
        case "hidden":
            return !field.visible;
        case "disabled":
            return !field.enabled;
        case "required":
            return field.required;
    }
}

export function createDevtoolsController(
    options: DevtoolsControllerOptions,
): DevtoolsController {
    const maxClientEvents = Math.max(
        1,
        Math.floor(options.maxClientEvents ?? DEFAULT_MAX_CLIENT_EVENTS),
    );
    const pageSize = Math.max(
        1,
        Math.floor(options.pageSize ?? DEFAULT_PAGE_SIZE),
    );

    const listeners = new Set<(state: DevtoolsState) => void>();
    let disposed = false;
    let session: DebugSession | null = null;
    let ownsSession = false;
    let unsubscribeSession: (() => void) | null = null;
    let loadedFieldPages = 1;

    let state: DevtoolsState = {
        status: "disconnected",
        protocolVersion: null,
        errorMessage: null,
        activeTab: options.initialTab ?? "state",
        paused: false,
        snapshot: null,
        fields: [],
        totalFields: 0,
        nextFieldCursor: null,
        selectedFieldPath: null,
        selectedFieldDetail: null,
        fieldSearch: "",
        fieldFilter: "all",
        graphNodes: [],
        graphEdges: [],
        totalGraphNodes: 0,
        selectedGraphNode: null,
        graphSearch: "",
        events: [],
        droppedEvents: 0,
        sequenceGaps: 0,
        latestSeq: 0,
        eventTypeFilter: "",
        eventSearch: "",
    };

    const emit = (): void => {
        for (const listener of listeners) {
            try {
                listener(state);
            } catch {
                // Isolate UI listener failures from controller state.
            }
        }
    };

    const update = (patch: Partial<DevtoolsState>): void => {
        state = { ...state, ...patch };
        emit();
    };

    const checkProtocol = (version: unknown): boolean => {
        if (isProtocolVersionSupported(version)) return true;
        update({
            status: "incompatible-protocol",
            protocolVersion: typeof version === "number" ? version : null,
            errorMessage: `Unsupported debug protocol version: expected ${String(DEBUG_PROTOCOL_VERSION)}, received ${String(version)}.`,
        });
        return false;
    };

    const loadGraph = (activeSession: DebugSession): boolean => {
        const nodes: DebugGraphNodeDto[] = [];
        const edges: DebugGraphEdgeDto[] = [];
        const seenEdgeKeys = new Set<string>();
        const seenCursors = new Set<number>();
        let cursor = 0;
        let totalNodes = 0;

        while (!seenCursors.has(cursor)) {
            seenCursors.add(cursor);
            const dto = activeSession.graph({ cursor, limit: pageSize });
            if (!checkProtocol(dto.protocolVersion)) return false;
            totalNodes = dto.totalNodes;
            nodes.push(...dto.nodes);
            for (const edge of dto.edges) {
                const key = `${edge.from}\0${edge.to}\0${edge.facet}`;
                if (!seenEdgeKeys.has(key)) {
                    seenEdgeKeys.add(key);
                    edges.push(edge);
                }
            }
            if (dto.nextCursor === null) break;
            cursor = dto.nextCursor;
        }

        const selectedGraphNode =
            state.selectedGraphNode &&
            nodes.some((n) => n.schemaPath === state.selectedGraphNode)
                ? state.selectedGraphNode
                : (nodes[0]?.schemaPath ?? null);

        state = {
            ...state,
            graphNodes: nodes,
            graphEdges: edges,
            totalGraphNodes: totalNodes,
            selectedGraphNode,
        };
        return true;
    };

    const loadSnapshot = (
        activeSession: DebugSession,
        targetPages: number = loadedFieldPages,
    ): boolean => {
        const mergedFields: DebugFieldDto[] = [];
        const seenPaths = new Set<string>();
        let cursor: number | string = 0;
        let lastSnap: DebugSnapshotDto | null = null;
        const pagesToLoad = Math.max(1, targetPages);

        for (let page = 0; page < pagesToLoad; page++) {
            const snap = activeSession.snapshot({ cursor, limit: pageSize });
            if (!checkProtocol(snap.protocolVersion)) return false;
            lastSnap = snap;
            for (const f of snap.fields) {
                if (!seenPaths.has(f.path)) {
                    seenPaths.add(f.path);
                    mergedFields.push(f);
                }
            }
            if (snap.nextCursor === null) break;
            cursor = snap.nextCursor;
        }

        if (!lastSnap) return true;

        let selectedPath: DataPath | null = state.selectedFieldPath;
        let detail: DebugFieldDto | null = null;
        if (selectedPath !== null) {
            const inspected = activeSession.inspectField(selectedPath);
            if (inspected && !checkProtocol(inspected.protocolVersion)) {
                return false;
            }
            if (inspected) {
                detail = inspected;
            } else {
                selectedPath = mergedFields[0]?.path ?? null;
            }
        } else {
            selectedPath = mergedFields[0]?.path ?? null;
        }

        if (detail === null && selectedPath !== null) {
            const inspected = activeSession.inspectField(selectedPath);
            if (inspected && !checkProtocol(inspected.protocolVersion)) {
                return false;
            }
            detail = inspected;
        }

        state = {
            ...state,
            snapshot: lastSnap,
            fields: mergedFields,
            totalFields: lastSnap.totalFields,
            nextFieldCursor: lastSnap.nextCursor,
            selectedFieldPath: selectedPath,
            selectedFieldDetail: detail,
        };
        return true;
    };

    const appendEvents = (
        incoming: readonly DebugEventDto[],
        droppedFromServer?: number,
    ): boolean => {
        if (incoming.length === 0 && droppedFromServer === undefined) {
            return true;
        }

        let nextEvents = state.events.slice();
        let seqGaps = state.sequenceGaps;
        let latestSeq = state.latestSeq;

        for (const ev of incoming) {
            if (!checkProtocol(ev.protocolVersion)) return false;
            if (ev.seq <= latestSeq) continue;
            if (latestSeq > 0 && ev.seq > latestSeq + 1) {
                seqGaps += ev.seq - latestSeq - 1;
            }
            latestSeq = ev.seq;
            nextEvents.push(ev);
        }

        if (nextEvents.length > maxClientEvents) {
            nextEvents = nextEvents.slice(nextEvents.length - maxClientEvents);
        }

        state = {
            ...state,
            events: nextEvents,
            droppedEvents:
                droppedFromServer !== undefined
                    ? droppedFromServer
                    : state.droppedEvents,
            sequenceGaps: seqGaps,
            latestSeq,
        };
        return true;
    };

    const loadInitialEvents = (activeSession: DebugSession): boolean => {
        let sinceSeq = state.latestSeq;
        while (true) {
            const page = activeSession.events({
                sinceSeq,
                limit: maxClientEvents,
            });
            if (!checkProtocol(page.protocolVersion)) return false;
            if (!appendEvents(page.events, page.droppedCount)) return false;
            const lastEvent = page.events[page.events.length - 1];
            if (
                !lastEvent ||
                lastEvent.seq >= page.latestSeq ||
                lastEvent.seq <= sinceSeq
            ) {
                if (page.latestSeq > state.latestSeq) {
                    state = { ...state, latestSeq: page.latestSeq };
                }
                break;
            }
            sinceSeq = lastEvent.seq;
        }
        return true;
    };

    const ensureSubscribed = (): void => {
        if (
            disposed ||
            !session ||
            unsubscribeSession ||
            state.status !== "connected"
        ) {
            return;
        }
        const activeSession = session;
        unsubscribeSession = activeSession.subscribe((batch) => {
            if (disposed || state.paused) return;
            if (!activeSession.connected) {
                update({ status: "disconnected" });
                return;
            }
            try {
                const retention = activeSession.events({
                    sinceSeq: Number.MAX_SAFE_INTEGER,
                    limit: 1,
                });
                if (!checkProtocol(retention.protocolVersion)) return;
                if (!appendEvents(batch, retention.droppedCount)) return;
                if (!loadSnapshot(activeSession)) return;
                state = {
                    ...state,
                    status: "connected",
                    protocolVersion: DEBUG_PROTOCOL_VERSION,
                    errorMessage: null,
                };
                emit();
            } catch (err) {
                update({
                    status: "error",
                    errorMessage:
                        err instanceof Error ? err.message : String(err),
                });
            }
        });
    };

    const refresh = (): void => {
        if (disposed || !session) return;
        if (!session.connected) {
            update({ status: "disconnected" });
            return;
        }
        try {
            if (!loadSnapshot(session)) return;
            if (!loadGraph(session)) return;
            if (!loadInitialEvents(session)) return;
            state = {
                ...state,
                status: "connected",
                protocolVersion: DEBUG_PROTOCOL_VERSION,
                errorMessage: null,
            };
            ensureSubscribed();
            emit();
        } catch (err) {
            update({
                status: "error",
                errorMessage: err instanceof Error ? err.message : String(err),
            });
        }
    };

    // Connect immediately on creation.
    try {
        if (isDebugApi(options.source)) {
            session = options.source.connect();
            ownsSession = true;
        } else {
            session = options.source;
            ownsSession = false;
        }

        if (!checkProtocol(session.protocolVersion)) {
            if (ownsSession) {
                session.disconnect();
            }
            session = null;
        } else if (!session.connected) {
            state = {
                ...state,
                status: "disconnected",
                protocolVersion: session.protocolVersion,
            };
        } else {
            state = {
                ...state,
                status: "connected",
                protocolVersion: session.protocolVersion,
            };
            refresh();
        }
    } catch (err) {
        state = {
            ...state,
            status: "error",
            errorMessage: err instanceof Error ? err.message : String(err),
        };
    }

    return {
        getState: () => state,

        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },

        setTab(tab) {
            if (state.activeTab === tab) return;
            update({ activeTab: tab });
        },

        setFieldSearch(query) {
            if (state.fieldSearch === query) return;
            update({ fieldSearch: query });
        },

        setFieldFilter(filter) {
            if (state.fieldFilter === filter) return;
            update({ fieldFilter: filter });
        },

        selectField(path) {
            if (disposed || !session || !session.connected) {
                update({
                    selectedFieldPath: path,
                    selectedFieldDetail: null,
                });
                return;
            }
            if (path === null) {
                update({
                    selectedFieldPath: null,
                    selectedFieldDetail: null,
                });
                return;
            }
            try {
                const detail = session.inspectField(path);
                if (detail && !checkProtocol(detail.protocolVersion)) return;
                update({
                    selectedFieldPath: path,
                    selectedFieldDetail: detail,
                });
            } catch (err) {
                update({
                    status: "error",
                    errorMessage:
                        err instanceof Error ? err.message : String(err),
                });
            }
        },

        loadMoreFields() {
            if (
                disposed ||
                !session ||
                !session.connected ||
                state.nextFieldCursor === null
            ) {
                return;
            }
            try {
                const snap = session.snapshot({
                    cursor: state.nextFieldCursor,
                    limit: pageSize,
                });
                if (!checkProtocol(snap.protocolVersion)) return;
                loadedFieldPages += 1;
                const seen = new Set(state.fields.map((f) => f.path));
                const merged = [
                    ...state.fields,
                    ...snap.fields.filter((f) => !seen.has(f.path)),
                ];
                update({
                    snapshot: snap,
                    fields: merged,
                    totalFields: snap.totalFields,
                    nextFieldCursor: snap.nextCursor,
                });
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (/stale.*cursor/i.test(msg)) {
                    // Per 22 §3: pagination restarts cleanly from cursor 0 on a stale cursor.
                    loadedFieldPages = 1;
                    try {
                        if (!loadSnapshot(session, 1)) return;
                        state = {
                            ...state,
                            status: "connected",
                            errorMessage: null,
                        };
                        emit();
                    } catch (retryErr) {
                        update({
                            status: "error",
                            errorMessage:
                                retryErr instanceof Error
                                    ? retryErr.message
                                    : String(retryErr),
                        });
                    }
                    return;
                }
                update({
                    status: "error",
                    errorMessage: msg,
                });
            }
        },

        setGraphSearch(query) {
            if (state.graphSearch === query) return;
            update({ graphSearch: query });
        },

        selectGraphNode(schemaPath) {
            if (state.selectedGraphNode === schemaPath) return;
            update({ selectedGraphNode: schemaPath });
        },

        jumpToGraphNode(schemaPath) {
            update({
                activeTab: "graph",
                selectedGraphNode: schemaPath,
            });
        },

        getGraphRelations(schemaPath) {
            const node = state.graphNodes.find(
                (n) => n.schemaPath === schemaPath,
            );
            if (!node) return null;
            return {
                node,
                upstream: state.graphEdges.filter((e) => e.to === schemaPath),
                downstream: state.graphEdges.filter(
                    (e) => e.from === schemaPath,
                ),
            };
        },

        getEventsForPath(pathOrSchemaPath) {
            return state.events.filter((ev) => {
                const detail = ev.detail;
                for (const key of [
                    "dataPath",
                    "schemaPath",
                    "path",
                    "target",
                ]) {
                    const val = detail[key];
                    if (typeof val === "string" && val === pathOrSchemaPath) {
                        return true;
                    }
                }
                const entries = detail.entries;
                if (Array.isArray(entries)) {
                    for (const entry of entries) {
                        if (
                            entry !== null &&
                            typeof entry === "object" &&
                            !Array.isArray(entry) &&
                            typeof entry.path === "string" &&
                            entry.path === pathOrSchemaPath
                        ) {
                            return true;
                        }
                    }
                }
                return false;
            });
        },

        setEventTypeFilter(type) {
            if (state.eventTypeFilter === type) return;
            update({ eventTypeFilter: type });
        },

        setEventSearch(query) {
            if (state.eventSearch === query) return;
            update({ eventSearch: query });
        },

        setPaused(paused) {
            if (state.paused === paused) return;
            update({ paused });
            if (!paused) {
                refresh();
            }
        },

        clearTimeline() {
            update({
                events: [],
                sequenceGaps: 0,
            });
        },

        refresh,

        getFilteredFields() {
            const q = state.fieldSearch.trim().toLowerCase();
            return state.fields.filter((f) => {
                if (!matchesFieldFilter(f, state.fieldFilter)) return false;
                if (!q) return true;
                return (
                    f.path.toLowerCase().includes(q) ||
                    f.schemaPath.toLowerCase().includes(q) ||
                    f.kind.toLowerCase().includes(q) ||
                    (f.fieldType?.toLowerCase().includes(q) ?? false)
                );
            });
        },

        getFilteredGraphNodes() {
            const q = state.graphSearch.trim().toLowerCase();
            if (!q) return state.graphNodes;
            return state.graphNodes.filter(
                (n) =>
                    n.schemaPath.toLowerCase().includes(q) ||
                    n.kind.toLowerCase().includes(q) ||
                    (n.fieldType?.toLowerCase().includes(q) ?? false),
            );
        },

        getFilteredEvents() {
            const q = state.eventSearch.trim().toLowerCase();
            const typeFilter = state.eventTypeFilter;
            return state.events.filter((ev) => {
                if (typeFilter && ev.type !== typeFilter) return false;
                if (!q) return true;
                if (ev.type.toLowerCase().includes(q)) return true;
                try {
                    return JSON.stringify(ev.detail).toLowerCase().includes(q);
                } catch {
                    return false;
                }
            });
        },

        getEventTypes() {
            const set = new Set<string>();
            for (const ev of state.events) {
                set.add(ev.type);
            }
            return [...set].sort();
        },

        dispose() {
            if (disposed) return;
            disposed = true;
            if (unsubscribeSession) {
                unsubscribeSession();
                unsubscribeSession = null;
            }
            if (session && (ownsSession || options.disconnectOnDispose)) {
                try {
                    session.disconnect();
                } catch {
                    // Ignore disconnect errors during teardown.
                }
            }
            session = null;
            state = { ...state, status: "disconnected" };
            emit();
            listeners.clear();
        },
    };
}
