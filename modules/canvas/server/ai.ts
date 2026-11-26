/* "Write with AI" for Mermaid diagrams: a description (and optionally the current code) in, Mermaid code out. */

export function mermaidPrompt(prompt: string, code: string) {
  const system = `You write Mermaid diagram code for Cortex, a personal whiteboard app. Reply with only the Mermaid code: no explanation, no Markdown fences.
Rules:
- Use a diagram type that suits the request (flowchart, sequenceDiagram, mindmap, classDiagram, erDiagram, gantt, stateDiagram-v2, timeline, journey).
- For flowcharts prefer "flowchart TD" or "flowchart LR". Keep labels short; put labels with punctuation in double quotes.
- Never use click handlers, links, HTML or %%{init}%% directives.
- Use British English.`;
  const user = code.trim() ? `Change this diagram: ${prompt.trim()}\n\nCurrent code:\n${code}` : `Draw: ${prompt.trim()}`;
  return { system, messages: [{ role: "user" as const, content: user }], maxTokens: 3000, temperature: 0.3 };
}

/** Strips a ```mermaid … ``` wrapper and any directive lines a model adds anyway. */
export function cleanMermaid(text: string): string {
  const fenced = text.match(/```(?:mermaid)?\s*\n([\s\S]*?)```/i);
  return (fenced ? fenced[1] : text)
    .split("\n")
    .filter((l) => !/^\s*%%\{/.test(l) && !/^\s*click\s/i.test(l))
    .join("\n")
    .trim();
}
