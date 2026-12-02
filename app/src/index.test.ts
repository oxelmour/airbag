import { describe, expect, it } from "vitest";

import { APP_PACKAGE } from "./index.js";

describe("placeholder", () => {
  it("exports the package name", () => {
    expect(APP_PACKAGE).toBe("@airbag/app");
  });
});
