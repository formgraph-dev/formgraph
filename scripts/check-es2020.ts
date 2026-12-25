#!/usr/bin/env bun
// Verifies that built ES2020/Hermes-targeted core packages contain no forbidden
// DOM, Node, or post-ES2020/non-Hermes global references or `node:` specifiers (D24).
// Uses the TypeScript JS parser to inspect AST identifier references and module
// specifiers, avoiding false positives on string literals, comments, property
// names, or locally bound identifiers.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

import type * as tsType from "@typescript/typescript6";

const rootDir = resolve(import.meta.dirname, "..");

function loadTypeScript(): typeof tsType {
    const requireFromRoot = createRequire(resolve(rootDir, "package.json"));
    for (const specifier of ["@typescript/typescript6", "typescript"]) {
        try {
            const mod = requireFromRoot(specifier) as typeof tsType;
            if (
                typeof mod?.createSourceFile === "function" &&
                mod?.ScriptTarget
            ) {
                return mod;
            }
        } catch {
            // try next specifier
        }
    }
    throw new Error(
        "Unable to resolve a TypeScript Compiler API parser ('@typescript/typescript6' or 'typescript') for ES2020/Hermes portability check.",
    );
}

const ts = loadTypeScript();

const CORE_PACKAGES = [
    "packages/contract",
    "packages/expr-jsonlogic",
    "packages/expr-fn",
    "packages/engine",
] as const;

const FORBIDDEN_GLOBALS: ReadonlySet<string> = new Set([
    "window",
    "document",
    "Buffer",
    "TextEncoder",
    "TextDecoder",
    "structuredClone",
]);

const FORBIDDEN_PROCESS_PROPS: ReadonlySet<string> = new Set([
    "env",
    "argv",
    "cwd",
    "nextTick",
    "platform",
    "version",
]);

function collectJsFiles(dir: string): string[] {
    if (!existsSync(dir)) {
        return [];
    }
    const results: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...collectJsFiles(full));
        } else if (entry.isFile() && /\.(?:m?js)$/.test(entry.name)) {
            results.push(full);
        }
    }
    return results;
}

function collectBindingNames(name: tsType.BindingName, out: Set<string>): void {
    if (ts.isIdentifier(name)) {
        out.add(name.text);
        return;
    }
    for (const elem of name.elements) {
        if (ts.isBindingElement(elem)) {
            collectBindingNames(elem.name, out);
        }
    }
}

function collectHoistedBindings(
    statements: tsType.NodeArray<tsType.Statement>,
    out: Set<string>,
): void {
    for (const stmt of statements) {
        if (ts.isImportDeclaration(stmt)) {
            const clause = stmt.importClause;
            if (clause?.name) {
                out.add(clause.name.text);
            }
            if (clause?.namedBindings) {
                if (ts.isNamespaceImport(clause.namedBindings)) {
                    out.add(clause.namedBindings.name.text);
                } else {
                    for (const spec of clause.namedBindings.elements) {
                        out.add(spec.name.text);
                    }
                }
            }
        } else if (ts.isFunctionDeclaration(stmt) && stmt.name) {
            out.add(stmt.name.text);
        } else if (ts.isClassDeclaration(stmt) && stmt.name) {
            out.add(stmt.name.text);
        } else if (ts.isVariableStatement(stmt)) {
            for (const decl of stmt.declarationList.declarations) {
                collectBindingNames(decl.name, out);
            }
        }
    }
}

function collectFunctionVarBindings(root: tsType.Node, out: Set<string>): void {
    const walk = (node: tsType.Node): void => {
        if (
            node !== root &&
            (ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node))
        ) {
            return;
        }
        if (
            ts.isVariableDeclarationList(node) &&
            (node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0
        ) {
            for (const decl of node.declarations) {
                collectBindingNames(decl.name, out);
            }
        }
        ts.forEachChild(node, walk);
    };
    ts.forEachChild(root, walk);
}

function isNonReferenceIdentifier(node: tsType.Identifier): boolean {
    const parent = node.parent;
    if (!parent) {
        return false;
    }
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
        return true;
    }
    if (
        (ts.isPropertyAssignment(parent) ||
            ts.isMethodDeclaration(parent) ||
            ts.isGetAccessorDeclaration(parent) ||
            ts.isSetAccessorDeclaration(parent) ||
            ts.isPropertyDeclaration(parent)) &&
        parent.name === node
    ) {
        return true;
    }
    if (
        (ts.isLabeledStatement(parent) ||
            ts.isBreakStatement(parent) ||
            ts.isContinueStatement(parent)) &&
        parent.label === node
    ) {
        return true;
    }
    if (
        ts.isBindingElement(parent) &&
        (parent.name === node || parent.propertyName === node)
    ) {
        return true;
    }
    if (
        (ts.isVariableDeclaration(parent) ||
            ts.isParameter(parent) ||
            ts.isFunctionDeclaration(parent) ||
            ts.isFunctionExpression(parent) ||
            ts.isClassDeclaration(parent) ||
            ts.isClassExpression(parent)) &&
        parent.name === node
    ) {
        return true;
    }
    if (
        ts.isImportClause(parent) ||
        ts.isImportSpecifier(parent) ||
        ts.isNamespaceImport(parent) ||
        ts.isExportSpecifier(parent)
    ) {
        return true;
    }
    return false;
}

interface Violation {
    readonly message: string;
    readonly line: number;
}

export function checkFile(filePath: string, sourceText: string): Violation[] {
    const sf = ts.createSourceFile(
        filePath,
        sourceText,
        ts.ScriptTarget.ESNext,
        true,
        ts.ScriptKind.JS,
    );
    const violations: Violation[] = [];
    const scopes: Set<string>[] = [];

    const isBound = (name: string): boolean => {
        for (let i = scopes.length - 1; i >= 0; i--) {
            if (scopes[i]?.has(name)) {
                return true;
            }
        }
        return false;
    };

    const report = (node: tsType.Node, message: string): void => {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        violations.push({ message, line: line + 1 });
    };

    const checkSpecifier = (spec: tsType.Expression): void => {
        if (ts.isStringLiteralLike(spec) && spec.text.startsWith("node:")) {
            report(spec, `forbidden 'node:' specifier '${spec.text}'`);
        }
    };

    const topScope = new Set<string>();
    collectHoistedBindings(sf.statements, topScope);
    collectFunctionVarBindings(sf, topScope);
    scopes.push(topScope);

    const visit = (node: tsType.Node): void => {
        if (ts.isImportDeclaration(node)) {
            checkSpecifier(node.moduleSpecifier);
            return;
        }
        if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
            checkSpecifier(node.moduleSpecifier);
            return;
        }
        if (
            ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword
        ) {
            const firstArg = node.arguments[0];
            if (firstArg) {
                checkSpecifier(firstArg);
            }
        }

        if (
            ts.isFunctionLike(node) ||
            ts.isBlock(node) ||
            ts.isForStatement(node) ||
            ts.isForInStatement(node) ||
            ts.isForOfStatement(node) ||
            ts.isCatchClause(node) ||
            ts.isClassLike(node)
        ) {
            const scope = new Set<string>();
            if (ts.isFunctionLike(node)) {
                if ("name" in node && node.name && ts.isIdentifier(node.name)) {
                    scope.add(node.name.text);
                }
                for (const param of node.parameters) {
                    collectBindingNames(param.name, scope);
                }
                if ("body" in node && node.body && ts.isBlock(node.body)) {
                    collectHoistedBindings(node.body.statements, scope);
                    collectFunctionVarBindings(node.body, scope);
                }
            } else if (ts.isBlock(node)) {
                collectHoistedBindings(node.statements, scope);
            } else if (ts.isCatchClause(node) && node.variableDeclaration) {
                collectBindingNames(node.variableDeclaration.name, scope);
            } else if (ts.isClassLike(node) && node.name) {
                scope.add(node.name.text);
            } else if (
                (ts.isForStatement(node) ||
                    ts.isForInStatement(node) ||
                    ts.isForOfStatement(node)) &&
                node.initializer &&
                ts.isVariableDeclarationList(node.initializer)
            ) {
                for (const decl of node.initializer.declarations) {
                    collectBindingNames(decl.name, scope);
                }
            }
            scopes.push(scope);
            ts.forEachChild(node, visit);
            scopes.pop();
            return;
        }

        if (ts.isIdentifier(node) && !isNonReferenceIdentifier(node)) {
            const name = node.text;
            if (!isBound(name)) {
                if (FORBIDDEN_GLOBALS.has(name)) {
                    report(node, `forbidden ES2020/Hermes global '${name}'`);
                } else if (
                    name === "process" &&
                    ts.isPropertyAccessExpression(node.parent) &&
                    node.parent.expression === node &&
                    FORBIDDEN_PROCESS_PROPS.has(node.parent.name.text)
                ) {
                    report(
                        node.parent,
                        `forbidden Node global 'process.${node.parent.name.text}'`,
                    );
                } else if (
                    name === "eval" &&
                    ts.isCallExpression(node.parent) &&
                    node.parent.expression === node
                ) {
                    report(node.parent, "forbidden dynamic 'eval(...)'");
                } else if (
                    name === "Function" &&
                    ts.isNewExpression(node.parent) &&
                    node.parent.expression === node
                ) {
                    report(
                        node.parent,
                        "forbidden dynamic 'new Function(...)'",
                    );
                }
            }
        }

        ts.forEachChild(node, visit);
    };

    ts.forEachChild(sf, visit);
    return violations;
}

if (import.meta.main) {
    let filesChecked = 0;
    let totalViolations = 0;

    for (const pkgDir of CORE_PACKAGES) {
        const distDir = resolve(rootDir, pkgDir, "dist");
        const files = collectJsFiles(distDir);
        for (const file of files) {
            filesChecked++;
            const source = readFileSync(file, "utf8");
            const violations = checkFile(file, source);
            for (const v of violations) {
                console.error(`[FAIL] ${file}:${String(v.line)}: ${v.message}`);
                totalViolations++;
            }
        }
    }

    if (filesChecked === 0) {
        console.error(
            "No built dist/*.js files found for ES2020 core packages. Run build first.",
        );
        process.exit(1);
    }

    if (totalViolations > 0) {
        console.error(
            `\nES2020/Hermes portability check failed with ${String(totalViolations)} violation(s).`,
        );
        process.exit(1);
    }

    console.log(
        `ES2020/Hermes portability check passed (${String(filesChecked)} built file(s) verified).`,
    );
}
