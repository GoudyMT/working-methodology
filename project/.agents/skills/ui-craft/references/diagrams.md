# Diagrams That Explain

For any diagram or figure that explains a system, a plan or a result:

- **One claim per figure,** stated in its caption as one sentence.
- **Draw the mechanism, not the name:** a request's path through the cache, not a box labelled "cache". **Every arrow gets a verb** ("writes", "polls every 30 s").
- **Never color alone:** a state also shows in shape, position, pattern or a label, so it reads in forced colors and to a color-blind reader.
- **The first screen is the answer:** the main idea as a picture and one sentence; detail follows.
- Every label, arrow and number passes rule:anti-hallucination before the figure is handed over.
- **The project map:** a project's goal, progress and parts live in `.kit/project-map.json` (start from `.claude/kit/project-map-example.json`); `node .claude/project-map.mjs check` holds it to the repo (paths exist, links have verbs, "done" has evidence) and `render` draws one plain page, refreshed at each closeout. Simple and trackable beats rich: no rings, no hero numbers.

Why: a figure that names parts without showing how they connect looks like understanding and explains nothing.
