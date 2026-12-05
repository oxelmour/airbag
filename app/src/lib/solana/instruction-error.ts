function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Shared with buy_cover: Kit decodes both the instruction index and custom code as bigint.
export function readInstructionCustomCode(error: unknown, expectedIndex: number) {
  if (!isRecord(error) || !Array.isArray(error.InstructionError)) return undefined;
  const [instructionIndex, instructionError] = error.InstructionError;
  if (
    (instructionIndex !== expectedIndex && instructionIndex !== BigInt(expectedIndex)) ||
    !isRecord(instructionError) ||
    (typeof instructionError.Custom !== "number" && typeof instructionError.Custom !== "bigint")
  )
    return undefined;
  return instructionError.Custom;
}
