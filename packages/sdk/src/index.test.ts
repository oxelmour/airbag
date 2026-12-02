import { describe, expect, it } from "vitest";

import { SDK_PACKAGE } from "./index.js";

describe("placeholder", () => {
  it("exports the package name", () => {
    expect(SDK_PACKAGE).toBe("@airbag/sdk");
  });
});
