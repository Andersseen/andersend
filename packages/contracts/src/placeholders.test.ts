import { describe, expect, it } from "vitest";
import { unsupportedPlaceholders } from "./placeholders";

describe("unsupportedPlaceholders", () => {
  it.each([
    ["{{first-name}}", ["{{first-name}}"]],
    ["{{ user.name }} {{user.name}}", ["{{ user.name }}", "{{user.name}}"]],
    ["{{#if a}}x{{/if}}", ["{{#if a}}", "{{/if}}"]],
    ["{{{name}}}", ["{{{name}}"]],
    ["{{}}", ["{{}}"]],
    ["Hi {{name", ["{{name"]],
    ["{{nombre_año}}", ["{{nombre_año}}"]],
  ])("finds %s", (source, expected) => {
    expect(unsupportedPlaceholders(source)).toEqual(expected);
  });

  it.each([
    "Hi {{name}}, {{ order_2 }}",
    "{{\n  name\n}}",
    "@media (max-width:600px){.a{color:red}}",
    ".a{color:{{color}}}",
    "{x} } {",
    '{"a":{"b":1}}',
  ])("accepts %j", (source) => {
    expect(unsupportedPlaceholders(source)).toEqual([]);
  });

  it("shortens long ones and stays fast on hostile input", () => {
    expect(unsupportedPlaceholders(`{{${"a-".repeat(100)}}}`)[0]).toHaveLength(41);
    const started = Date.now();
    unsupportedPlaceholders("{".repeat(500_000));
    unsupportedPlaceholders("{{a".repeat(160_000));
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
