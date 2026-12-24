# ParlNote

A single-user, in-memory example for live French dictation and teacher corrections. Reloading clears all questions. Choose **Try example** on an empty page to explore a sample handout. There is no session manager or application backend.

## Run locally

Use Node.js 22 or 24 and npm. From the project directory run

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Open the URL printed by Vite in desktop Chrome. Once dependencies are installed, only the second command is needed.

## Current workflow

1. Type anywhere in the continuous transcript, or click **Start recording**. Chrome's Web Speech API checks the selected French locale. **On-device only** requires local support. **Set up & start** allows a language pack download if needed. Some devices only support short phrases. Selecting **Browser service** explicitly allows the browser to send audio to its speech provider. The app never saves audio.
2. While recording or paused, edit earlier text directly. These changes fix what the learner said. Final results append to the end. The changing interim result stays in the footer. Press Enter to start a new paragraph. Undo preserves subsequent dictation.
3. Click **Stop** to review, or **Review text** after typing manually. In **Correct**, replace *à le* with *au* in *Je vais à le cinéma.* The red struck-through words are protected. Edit the current wording directly.
4. Select **Reformulate** to start with *Je vais au cinéma.* without correction marks. Edit in place to add a green alternative. Erase that alternative to return to the corrected sentence. **Correct** shows the marks again.
5. **Original** shows the verified transcript. **Corrections** returns to review. Choose **Fix transcript** to change the verified text. A change to an annotated passage clears the affected annotations. Undo restores them.
6. **Finish** stops dictation and locks the question for reading. **Edit** reopens it. Use **Previous page** and **Next page** to move between questions. Advancing from the last question creates a blank one. Each has its own text, annotations and undo history.
7. **Export PDF** lets you print all questions or just the current one, with either the full transcript or educational edits only. Pause recording if prompted, then choose **Save as PDF** in Chrome. Use A4 and turn off browser headers and footers.

## Planned changes

The [next steps](ROADMAP.md#next-steps) cover automatic reformulation when you replace selected text during review and a simpler recording toolbar. The current version still uses the **Reformulate** button and shows **Pause** and **Stop** together while recording.

## Check the example

- `npm test` runs the French comparison, history and speech adapter tests.
- `npm run test:browser` uses an installed desktop Chrome, a separate local server on port 5185 and synthetic recognition events. It checks the live editor and produces temporary print samples under `test-results/`. It never needs a microphone.
- `npm run build` type-checks the project and builds the frontend.

The browser tests cannot establish real microphone quality or continuous recognition support on your device. To check manually, say two short phrases, change the first using **Fix transcript** as you speak again, then verify that both the edit and the new text remain.
