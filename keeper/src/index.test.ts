import { describe, expect, it } from "vitest";

import { isAirbagProgramLog, KEEPER_PACKAGE } from "./index.js";

describe("placeholder", () => {
  it("exports the package name", () => {
    expect(KEEPER_PACKAGE).toBe("@airbag/keeper");
  });

  it("recognizes logs emitted by the generated Airbag program address", () => {
    expect(
      isAirbagProgramLog("Program DRG6kAhhmDL2WxJZ8HHJQAwmziAHeWKn7ZuWLjiuzWfB invoke [1]")
    ).toBe(true);
    expect(isAirbagProgramLog("Program 11111111111111111111111111111111 invoke [1]")).toBe(false);
  });
});
