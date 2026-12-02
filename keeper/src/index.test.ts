import { describe, expect, it } from "vitest";

import { KEEPER_PACKAGE } from "./index.js";

describe("placeholder", () => {
  it("exports the package name", () => {
    expect(KEEPER_PACKAGE).toBe("@airbag/keeper");
  });
});
