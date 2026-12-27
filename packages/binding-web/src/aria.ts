/**
 * Builds an HTML `aria-describedby` attribute string from active description
 * and feedback element IDs.
 */
export function describeBy(
    hasDescription: boolean,
    hasFeedback: boolean,
    ids: { readonly description: string; readonly feedback: string },
): string | undefined {
    const parts: string[] = [];
    if (hasDescription) parts.push(ids.description);
    if (hasFeedback) parts.push(ids.feedback);
    return parts.length > 0 ? parts.join(" ") : undefined;
}
