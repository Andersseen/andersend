import { describe, expect, it } from "vitest";
import { deployedCommit, migrationStatus } from "../scripts/lib/api-status";

describe("api:status", () => {
  it("reads the commit that deploy:api recorded, and never guesses one", () => {
    const tagged = (tag?: string) => ({ id: "v1", annotations: { "workers/tag": tag } });
    expect(deployedCommit(tagged("579209e43976"))).toBe("579209e43976");
    expect(deployedCommit(tagged("579209e43976-dirty"))).toBe("579209e43976-dirty");
    expect(deployedCommit(tagged("release-1"))).toBeNull();
    expect(deployedCommit(tagged())).toBeNull();
    expect(deployedCommit({ id: "v1" })).toBeNull();
  });

  it("lists what is pending and what this checkout does not know", () => {
    expect(migrationStatus(["0002_b.sql", "0001_a.sql"], ["0001_a.sql"])).toEqual({
      last: "0001_a.sql",
      pending: ["0002_b.sql"],
      unknown: [],
    });
    expect(migrationStatus(["0001_a.sql"], ["0001_a.sql", "0002_b.sql"])).toEqual({
      last: "0002_b.sql",
      pending: [],
      unknown: ["0002_b.sql"],
    });
    expect(migrationStatus(["0001_a.sql"], []).last).toBeNull();
  });
});
