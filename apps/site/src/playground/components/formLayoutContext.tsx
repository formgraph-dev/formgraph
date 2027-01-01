import {
    createContext,
    useContext,
    type Element as SolidElement,
} from "solid-js";

export const ContainerTracksContext = createContext<() => number>(() => 12);

export function ContainerTracksProvider(props: {
    readonly tracks: () => number;
    readonly children: SolidElement;
}): SolidElement {
    return (
        <ContainerTracksContext value={props.tracks}>
            {props.children}
        </ContainerTracksContext>
    );
}

export function useContainerTracks(): () => number {
    return useContext(ContainerTracksContext);
}
