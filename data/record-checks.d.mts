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

export declare const UTC_SECOND: RegExp;

export declare function occurredAtOf(date: unknown): number;

export declare function recordsProblem(
  records: readonly unknown[],
  corner: { sourceKind: SourceKind; legIds: ReadonlySet<string> },
): { index: number; reason: string } | undefined;
