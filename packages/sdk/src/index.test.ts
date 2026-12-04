import { describe, expect, it } from "vitest";

import { AIRBAG_PROGRAM_ADDRESS, SDK_PACKAGE } from "./index.js";

describe("placeholder", () => {
  it("exports the package name", () => {
    expect(SDK_PACKAGE).toBe("@airbag/sdk");
  });

  it("exports the program address generated from the Rust IDL", () => {
    expect(AIRBAG_PROGRAM_ADDRESS).toBe("EdFTX3LfK9boJL96gw9XdLseDv212XCWCqFKj1X348cE");
  });
});
