# Plain Flows page: screenshots

Taken from the packaged Windows app (this branch merged with the flow guardrails and the composer file dialog), 1280 x 800,
with invented Example Co data and no cloud model. Each state below was produced by running the real flow in the app:
a billing flow was frozen, November was run and approved, December was run on a file with the wrong columns (it fails),
and October was left waiting for approval. Approving, finishing, choosing files and the settings switch were all done
through the page's own controls, and the reports were checked (October 21,011.40, November 22,567.80).

Only the operating system's file dialog is stubbed, because it cannot be captured: it returns the file a person would pick.

| File | State |
| --- | --- |
| `01-plain-page.png` | What needs attention, the flows to run, recent runs |
| `02-technical-details.png` | One Technical details row opened |
| `03-advanced-open.png` | The Advanced row opened (the existing tools) |
| `04-files-chosen.png` | Files chosen with the dialog; Run enabled |
| `05-run-details.png` | A run's details, as before |
| `06-settings-switches.png` | Settings > Advanced: the two switches |
| `07-switch-off-classic-page.png` | The Flows page switch off: the existing page |
| `08-composer-add-files.png` | The composer after Attach: a path pill |

Known gaps seen in these screenshots, not changed here: the Journal entry form sits below the runs and is large; a
draft session's sidebar title shows the file's raw path; the run details still show "no source column resolved" for
a computed total.
