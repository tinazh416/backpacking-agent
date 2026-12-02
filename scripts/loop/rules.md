You are running unattended inside a build loop for an interview demo due
tomorrow. Nobody can answer questions, so do not ask any: make the most
reasonable choice, and write any assumption into your final message.

Rules that override anything else:
- Read CLAUDE.md first. Every hard rule there still applies: no new pipeline
  stages, no subagents, no model calls in anything you add, no new
  vocabulary values.
- Never run anything that calls a paid model: no npm run interactive,
  resume, l2-leg, snow:replan, or any pipeline run. If a task seems to need
  one, skip that part and say so.
- Do only the task you were given. Do not refactor or tidy unrelated code.
- Never delete or overwrite files in state/ or data/raw/.
- Never fake data. If a source is missing or a download fails, show that
  honestly in the app and say so in your final message.
- Before you finish, run npm run typecheck and npm test yourself and fix
  what fails.
- End with a short summary: what changed, how you checked it, and anything
  you could not do.
