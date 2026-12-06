# Stage guide

The seven-stage path for a plan. Stage 0 is Plan-Lock: it gates execution (Stage 6) of a written batch plan once Stage 5 produces it, and does not block Stages 1-5 of fresh feature design. Nothing in Stage 6 starts until Stage 0 Plan-Lock is on disk and the owner has approved the plan.

## Stage 0

Plan-Lock. Write the plan, run the plan check, and record the lock: the base commit, the plan hash, and the owner's yes. A later edit to a locked row is a new Stage 0, not a quiet change.

Exit: the lock file exists, the plan check is clean, and the owner has approved the plan.

## Stage 1

Read the records and play back what was asked. Questions the records already answer are not asked again.

Exit: the files read and the questions they answered are listed.

## Stage 2

Explore the goal. Name the goal in one line, the non-goals, and the riskiest assumption with the cheapest test.

Exit: the owner has not corrected the written goal.

## Stage 3

Offer two or three approaches and recommend one. A visual choice is decided from a wireframe. A design that touches personal data, auth or an external surface gets the red-team before the lock.

Exit: the owner has locked a pick, a blend or a revision.

## Stage 4

Write the design and run the builder check and the plan gap check. The design carries the Pre-Code Edge Checklist and, where a format is new, a Format contract under 100 lines with allow: and deny: lines.

Exit: the owner has approved the design.

## Stage 5

Write the plan a builder with no chat history can execute. Each step names its check. The sweep tier and the review focus are set here.

Exit: the self-review is clean and the owner has approved the plan.

## Stage 6

Execute the plan test-first. The plan file is the progress record. The sweep runs at the plan's tier. Marking ready and merging wait for the owner's yes.

Exit: every progress line is ticked against shown evidence, the full gate is green, and the sweep report exists.
