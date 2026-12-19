# Party identity

Which road user a story saves as the other party, and what kind the reply names. The root fix
(one party per road user, the same from its first mention to the reply) will be planned here.
Until then, this page lists the known gaps that a narrow fix left at main's reading on purpose.

## Follow-ups

- A pickup's cab that does not open the words, a sentence or a clause after a comma reads
  "A taxi", as on main: "I saw a crew cab turn right from Chastain onto Frey". #144 counts the
  pickup's word ("crew", "extended", "quad" and the rest in `PICKUP_CAB_BEFORE`,
  `convex/photonText.ts`) only at those openings. Anywhere else the same words can end another
  phrase ("When I left the quad cabs were turning right", "Me and my crew cabs kept turning
  right"), or the cab can be one a real taxi passed ("A taxi passed a crew cab and turned
  right"). A wider rule took "A taxi" from those real taxis, which is worse than main. The root
  fix should tell a pickup's cab from a taxi by the road user the parser saved, not by the words
  before "cab".
