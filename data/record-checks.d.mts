// Types for record-checks.mjs, so TypeScript programs without allowJs can import it.

export type SourceKind = "arrows" | "dots";

export type Maneuver =
  | "STRAIGHT"
  | "LEFT"
  | "RIGHT"
  | "U_TURN"
  | "STOPPED"
  | "LANE_CHANGE"
  | "BACKING"
  | "PARKED"
  | "OTHER";

export declare const SOURCE_KINDS: Readonly<Record<string, SourceKind>>;

export type CrashSource = "nyc" | "chicago" | "gdot";

export declare const SOURCES: Readonly<Record<string, CrashSource>>;

export declare const MANEUVERS: readonly Maneuver[];

export declare const RECORD_FIELDS: readonly string[];

export declare const VEHICLE_FIELDS: readonly string[];

export declare const LEG_ID: RegExp;

export declare const UTC_SECOND: RegExp;

export declare function occurredAtOf(date: unknown): number;

export declare const LEG_FIELDS: readonly string[];

export declare const CORNER_ARG_FIELDS: readonly string[];

export declare const MAX_SNAPSHOT_RECORDS: number;

export declare function keyListText(keys: readonly string[]): string;

export declare function keyListSha256(keys: readonly string[]): Promise<string>;

export declare function retrievedAtProblem(value: unknown): string | undefined;

export declare const CORNER_CHECKS: ReadonlyArray<{
  name: string;
  problem: (corner: Record<string, unknown>) => string | undefined;
}>;

export declare function cornerProblem(corner: object): string | undefined;

export declare function recordsProblem(
  records: readonly unknown[],
  corner: { source: CrashSource; sourceKind: SourceKind; legIds: ReadonlySet<string> },
): { index: number; reason: string } | undefined;
