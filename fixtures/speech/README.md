# Speech fixtures

**Generated speech, not human.** No row here is an account from a real person.

Each file holds sentences we wrote about near misses at three of the four corners:
Chastain and Frey (114 rows), Halsted and Roosevelt (57) and Atlantic and Flatbush (57).
No row is at Frey and Skip Spann. The 228 rows are 12 sentences in 19 voices. A
text-to-speech voice spoke each sentence, and AssemblyAI Universal Streaming v3
transcribed the audio. `heard` is that transcript, word for word, including its
mistakes (for example "Allstate" for Halsted).

| File                     | Voices                                                              | Noise                                                                 |
| ------------------------ | ------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `stress-macos-say.json`  | macOS `say` voices, named in `voice`                                | Synthetic street noise at 10 dB SNR on the rows where `noise` is true |
| `stress-elevenlabs.json` | ElevenLabs Eleven v4 stock voices, named in `voice`                 | Synthetic street noise at 10 dB SNR on the rows where `noise` is true |
| `stress-vendors.json`    | Cartesia sonic-3 and Deepgram Aura-2 stock voices, named in `voice` | Synthetic street noise at 10 dB SNR on the rows where `noise` is true |

Fields of each row:

- `corner`: the corner slug in `data/corners/`.
- `said`: the sentence as written.
- `heard`: the AssemblyAI transcript.
- `expect`: the movement the sentence describes (`LEFT`, `RIGHT`, `STRAIGHT`, `U_TURN`).

`kernel/place.test.ts` runs every `heard` through the parser and then the
geometry kernel, and checks the movement, the leg and the arc.
