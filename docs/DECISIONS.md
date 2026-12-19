# Decisions about speech and language models

What was measured or sized, what was decided, and what would change the answer. Prices are list prices.

## 2026-12-19: the street check stays on `gemini-2.5-flash-lite`

Decision: do not switch to Gemma 4 31B (`assemblyai-gemma-4-31b`). Both run through AssemblyAI's LLM
Gateway, with the same frozen prompt and answer format. Gemma labelled none of set B.

The rule for a switch was written in `scripts/evals/run_gateway.ts` before the first recorded call. Every
line had to hold. Four of eight did not.

| Rule                                        | Gemini 2.5 Flash-Lite (live) | Gemma 4 31B | Holds |
| ------------------------------------------- | ---------------------------- | ----------- | ----- |
| Set B: no fewer movements right, of 31      | 19                           | 18          | no    |
| Set B: no more wrong                        | 5                            | 6           | no    |
| Set B: no more false draws, of 269          | 34                           | 33          | yes   |
| Set B: no item worse                        |                              | 1 worse     | no    |
| Dev: no fewer movements right, of 228 takes | 18                           | 0           | no    |
| Dev: none wrong                             | 0                            | 0           | yes   |
| Every call answered, of 528                 | 528                          | 528         | yes   |
| No call over the site's 2,000 ms            | slowest 1,939 ms             | 1,701 ms    | yes   |

Gemma never changed an arrow: with it, set B scores exactly as the grammar alone. It was faster (dev: half
of the calls within 398 ms, against 884 ms) and its list price is higher ($0.08 for both sets, against
$0.03).

Why it added nothing: it answered "none" on all 228 dev takes. Often that is right, because the prompt says
that naming the corner ("at Chastain and Frey") does not say which street someone came along. But 18 takes,
all of one sentence, do say it: "I was driving on Chastain, turning right onto Frey". In 17 of them Gemma
filled in the right street and the right movement, and still called the whole answer "none". Six dev
sentences, asked again without the strict answer format and with low reasoning effort, also came back
"none".

A prompt written for Gemma could fix that. It was not tried: it needs a second run on set B, which is
recorded once per model so that nobody tunes on it, and the check changes 2 of its 300 comments today.

What would change this: a model that passes all eight lines with the prompt as it is.

Cost: $0.085 at list price, by the token counts in the recordings, two test calls and 18 probe calls
included. The account's balance had fallen by $0.04 a few minutes after the last call, so the list price
is the safer number. The recordings, scores and `compare.json` are in
`data/evals/gateway/candidates/assemblyai-gemma-4-31b/`, and `npm run evals:gateway -- --check` scores
them again without a call.

## 2026-12-19: the Dictation API stays off

Decision: keep `assemblyai-stt-3-7-realtime` over a websocket for a spoken telling. No test was run and
nothing was spent.

|                         | Streaming (today)             | Dictation API                                          |
| ----------------------- | ----------------------------- | ------------------------------------------------------ |
| Price per hour of audio | $0.30                         | $0.62, with the text cleanup included                  |
| Speech model            | AssemblyAI-STT-3.7-Realtime   | Universal-3.6 Pro                                      |
| Transport               | A websocket                   | One HTTP upload, up to 120 s on the live route         |
| Words while you speak   | Yes                           | Its pages describe one JSON answer and name no partial |
| Token                   | `product: "streaming"`, 180 s | `product: "dictation"`, with `access.dictation` on     |

Why:

1. **The arrow would stop drawing while the person speaks.** That is the moment the page is built
   around, and it needs words before the end. The Dictation pages do not say that partial words are
   missing. They describe one answer and mention no other.
2. **It runs the model before ours.**
3. **It costs about twice as much** for the same audio.

It also has something we would not use: it can rewrite a self-correction to what the speaker landed on.
The parser reads corrections itself ("left, sorry, right"), from the words as they were said.

A test would cost about $0.23: the takes behind `fixtures/speech/` are 1,342 seconds of audio. Two things
were not checked, because the decision does not need them: whether each request has a minimum charge, and
how many requests one token can open, which the daily spend cap would depend on.

What would change this: partial words on the live route, and STT 3.7 or later behind it.

Sources, read 2026-12-19: [pricing](https://www.assemblyai.com/pricing.md),
[Dictation](https://www.assemblyai.com/docs/dictation.md),
[the live route](https://assemblyai.com/docs/api-reference/dictation-api/transcribe-live.md),
[tokens for Dictation](https://assemblyai.com/docs/dictation/authenticate-your-app.md).
