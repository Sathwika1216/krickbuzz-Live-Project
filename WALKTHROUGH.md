# Walkthrough answers

These answers describe the code that is already running. They are not a scaling plan for features that are not implemented.

## How a missed ball is recovered

A client stores the last sequence it has applied with no gap (`krikbuzz:lastSeq:<matchId>`). On connect, and again after a drop, it opens a native WebSocket at `/ws?matchId=<id>&since=<that seq>`.

The server replays every persisted ball with `seq` greater than `since`, in order, before it delivers newer live balls to that socket. Live events that arrive during replay are buffered. The hub only advances its broadcast cursor by one sequence at a time. If sequence N+1 is missing while a later sequence is already queued, it loads the gap from the database (`getBallsSince`) and retries. It does not jump the cursor forward.

The browser does the same thing. It keeps balls in a map and applies a ball only when its sequence is exactly last contiguous sequence + 1. If a later ball arrives first, the client calls `GET /api/matches/:id/balls?since=<last contiguous seq>`, inserts the missing rows, and retries. The scoreboard sequence shown to the user moves only after that contiguous drain.

## How invented statistics are prevented

Ask the Match reads the current match cycle from the database and builds the scorecard in the scoring engine. Questions it can answer exactly (top scorer, total runs, wickets, run rate, target, and the other patterns in `answerDeterministicQuestion`) never go to a model. The numbers in those replies are the computed fields.

Questions the stored match cannot answer (weather, history, toss, predictions, and anything that does not refer to this match's deliveries) are refused before a provider call. Open match questions that do reach the model receive only a JSON context built from that scorecard and recent over totals. The prompt is not allowed to invent figures. After the model replies, every digit and supported number-word in the answer must already appear in that JSON. If any number is absent, or the model returns the unavailable phrase, the API returns the fixed refusal instead of the model text. Common statistics therefore stay on the database path, and model prose cannot introduce a new count.

## What breaks first at 100,000 fans

The single Node process. WebSocket fan-out, the simulator, chat rate limits, and Ask the Match rate limits all live in that process's memory. At 100,000 concurrent sockets the process runs out of connection memory and event-loop time while copying each ball to every client, before PostgreSQL or the AI provider is the first hard stop. A second instance would not help today: clients on the other process would miss live balls, rate limits would reset per process, and both processes could simulate the demo match. Those shared-bus and leader-election pieces are not part of the current deployment. Render is configured as one instance for that reason.
