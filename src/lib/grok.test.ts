import { describe, expect, it } from "vitest";
import { extractJsonFromModelText, extractResponsesOutputText } from "./grokParse";

describe("Grok Responses API parsing", () => {
  it("collects output_text parts from message items only", () => {
    const resp = {
      output: [
        { type: "reasoning", summary: [] },
        { type: "custom_tool_call", name: "x_keyword_search" },
        { type: "message", role: "assistant", content: [{ type: "output_text", text: "{\"a\":" }, { type: "output_text", text: "1}" }] },
      ],
    };
    expect(extractResponsesOutputText(resp)).toBe('{"a":1}');
  });

  it("pulls JSON out of fenced model text", () => {
    expect(extractJsonFromModelText('Sure:\n```json\n{"posts": [{"x": "}"} ]}\n```')).toEqual({ posts: [{ x: "}" }] });
    expect(() => extractJsonFromModelText("nothing")).toThrow();
  });
});
