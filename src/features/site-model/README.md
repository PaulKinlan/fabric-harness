# The site's model

`POST /_fabric/api/model` answers a question through Workers AI and the site's AI Gateway, for a new app on the site's account. Admins choose the model and the limits at `/admin` (in the Meter called `all`), and `SITE_` vars in `wrangler.jsonc` are where they start.

`POST /_fabric/api/hear` turns a minute of a video's sound into text, with Whisper. It counts as one question, and its cost counts in the same dollars.

## What keeps the spending in bounds

- `SITE_MODEL_EACH` questions a day for each account, or for each address when nobody is signed in. `SITE_MODEL_ANON`, when set (the live site sets 20), is the smaller limit for an address when nobody is signed in. `SITE_MODEL_ALL` is for everyone together, and `SITE_MODEL_DOLLARS` for everyone together in dollars.
- Before a question is sent, `Meter.ask` holds the most it could cost in dollars, from the text of the prompt and the output tokens it may use. That room is taken back when the answer ends (`spent`), which counts what it really cost. Many questions at once can't all pass a cap that way, and a stream that fails still settles what it used. A question that is still running when the Worker goes away leaves its room held until the day ends: the safe side.
- The answer is at most `TOKENS` (8,192) output tokens whatever `max_completion_tokens` asks for, and the prompt text is at most `MOST_CHARS` (400,000 characters, about 100,000 tokens). Pictures count as a fixed amount, not by their data, and attachments are resized before they are sent.
- When the answer has no usage chunk, `fallbackCost` counts four characters to a token, so a failed stream is never free.
- At 80% of the dollars or questions for the day, a row goes into the `alerts` table once; `/admin` shows it.

The site's model isn't offered to copies of an app (`src/features/copies`).
