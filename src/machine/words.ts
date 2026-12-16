const TURN_WORDS: Readonly<Record<string, string>> = {
  STRAIGHT: "straight",
  LEFT: "left turn",
  RIGHT: "right turn",
  U_TURN: "U-turn",
};

/** A movement key such as "roosevelt-w:STRAIGHT" in plain words: "From Roosevelt W, straight". */
export function movementWords(key: string | undefined): string {
  if (!key) return "No direction";
  const [leg, turn = ""] = key.split(":");
  const parts = leg.split("-");
  const side = /^[nsew]{1,2}$/.test(parts[parts.length - 1]) ? parts.pop()!.toUpperCase() : "";
  const street = parts.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  return `From ${street}${side ? " " + side : ""}, ${TURN_WORDS[turn] ?? turn.toLowerCase()}`;
}
