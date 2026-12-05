import { describe, expect, it } from "vitest";
import { devnetDeployment, localnetDeployment } from "@airbag/sdk";
import { deploymentFor } from "./loop.js";

describe("deploymentFor", () => {
  it("defaults to the localnet deployment", () => {
    expect(deploymentFor()).toBe(localnetDeployment);
    expect(deploymentFor("localnet")).toBe(localnetDeployment);
  });

  it("selects the devnet deployment", () => {
    expect(deploymentFor("devnet")).toBe(devnetDeployment);
    expect(deploymentFor("devnet").cluster).toBe("devnet");
  });

  it("rejects clusters without a deployment file", () => {
    expect(() => deploymentFor("mainnet")).toThrow("No deployment file for cluster");
  });
});
