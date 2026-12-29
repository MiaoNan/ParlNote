# ParlNote

ParlNote is a web application for teaching spoken French, English, Mandarin, Japanese and Korean. It transcribes learners’ responses in real time and lets teachers mark corrections and suggest alternative phrasing directly in the transcript. Teachers can export the annotated transcript as a PDF so learners can review each answer alongside the feedback.

![ParlNote showing grammar corrections in a French transcript and a suggested reformulation below the original sentence](image.png)

## Giving feedback

ParlNote keeps transcription errors separate from language corrections. All three kinds of edits start directly in the transcript.

| Edit | When to use it | Example |
| --- | --- | --- |
| **Direct edit** (*Track changes* off) | The speech recognizer misheard a word. Update the transcript without marking a learner error. | The learner said *Lyon*, but the transcript reads *Lille*. Replace *Lille* with *Lyon*. |
| **Correction** (*Track changes* on) | The learner made a grammar or vocabulary error. The transcript shows deletions in red and additions in green. | *Je vais à le cinéma.* → *Je vais au cinéma.* |
| **Reformulation** (*Track changes* on) | Offer a different way to express the selected words. The suggestion appears in green directly below them, with existing corrections intact. | *beaucoup aimé* → *adoré* |

## Run locally

Use Node.js 22 or 24, npm, and desktop Chrome. Run these commands from the project directory.

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Open the local URL shown by Vite. On subsequent runs, only the second command is needed. Choose **Try example** on a blank page to cycle through sample prompts and annotated transcripts without a microphone.

## Using ParlNote in a lesson

1. **Add a question and capture an answer.** Optionally type or paste a prompt in the collapsible **Question** box above the transcript. Choose the language to transcribe, such as **French (France)**, and start recording (`R`), or type the answer directly. New phrases appear at the end of the transcript, and off-language fragments are filtered out automatically. You can edit earlier text while listening.
2. **Review, then correct.** Manually pausing or stopping recording (`R`) leaves **Track changes** off. Fix speech recognition errors directly, then enable **Track changes** (`T`) to mark learner corrections. Red deletions are protected. Delete a selection before typing to record a correction. Direct edits to annotated words can remove their annotations. **Undo** restores them. You can resume recording at any time. If recording ends unexpectedly, tracking turns on for a nonempty transcript unless you are typing in it. Leaving during recording opens that answer in tracking mode when you return. Other page changes preserve your editing mode. Pausing, leaving and returning never request AI analysis. In **Automatic** mode, turning on **Track changes** yourself does.
3. **Suggest a reformulation.** With **Track changes** on, select text (such as *beaucoup aimé*) and start typing (*adoré*). The window shows your selection and proposed wording. Press `Enter` or **Done** to save, or `Esc` to cancel. Selecting text that overlaps an existing green highlight edits it in place and expands the highlight if the new selection is wider. Click a green suggestion to revise it, or clear it to remove it. Up and down arrows move between lines of the transcript.
4. **Preview feedback.** Toggle **Preview** (`P`) to view a read-only version of the revised text, and toggle **Show markup** (`M`) to switch between the clean final text and the marked-up corrections and reformulations. Turn **Preview** off to resume editing. A live word count appears at the bottom of the sheet.
5. **Move between questions.** Use **Previous page** / **Next page** (`←` / `→`) to navigate existing questions, and **New page** (`N`) in the recording toolbar to add a blank question at the end. Each question keeps its own prompt, transcript, feedback, and undo history.
6. **Export the handout.** Select **Export PDF**, then choose **Save as PDF** in the Chrome print dialog. The handout includes every question that has a prompt or transcript, with its corrections, reformulations, and clean final text. If you are still recording, ParlNote pauses the recording and waits for the last words before opening the dialog. Use A4 paper and turn off browser headers and footers.

### Keyboard shortcuts

Outside text fields (press `Esc` to leave one), you can use single-key shortcuts: `R` start/pause recording, `T` toggle **Track changes**, `P` toggle **Preview**, `M` toggle **Show markup**, `N` **New page**, `←` / `→` previous/next page, `Q` focus **Question**, `A` focus **Transcript**, `H` open **History**, and `?` open the **Keyboard shortcuts** dialog in the footer.

## Transcribing an online lesson

ParlNote can listen to a meeting instead of your microphone. Your student joins the meeting as usual and needs nothing else.

| Audio source | What is transcribed |
| --- | --- |
| **Microphone** | Your microphone. This is the default. |
| **Meeting Audio** | One application, such as Zoom, Teams or Tencent Meeting. |
| **Browser Tab** | One tab. Use it for Google Meet and other meetings in the browser. |
| **System Audio** | Everything the computer plays, including notifications and music. Use it when the others don’t work. |

1. Make sure everyone in the meeting has agreed to transcription.
2. Choose the source beside the recording button and select **Start recording**.
3. In Chrome’s dialog, choose the meeting and turn on its audio. The bars beside the clock move when sound arrives.
4. **Pause** ends transcription but keeps the meeting shared, so **Resume** and the next question don’t ask again. **Stop sharing** ends that too.

This needs current Chrome on macOS 15 or later, or on Windows 11. On a Mac, first allow Chrome under **System Settings**, **Privacy & Security**, **Screen & System Audio Recording**, and restart it. Real meetings on macOS and Windows have not been tested yet. [Transcribing a meeting](MEETING_AUDIO.md) lists the limits, troubleshooting steps and a test checklist.

## Speech recognition and privacy

ParlNote uses the browser’s Web Speech API and does not store audio. It never shows or stores the picture that Chrome shares along with a meeting’s sound. Typed input works without speech recognition.

- **Online transcription** is the default. The browser may send audio, including shared meeting audio, to its speech provider.
- **Offline transcription** runs on your device. The first recording automatically downloads the selected language model if needed and available. Wait for the pause icon before speaking.

## Optional Gemini suggestions

Suggestions are available for French only, **French (France)** and **French (Canada)**. For other languages no lesson text is analyzed or sent, and the sparkles say so.

Open **AI settings** (sliders beside transcription), enter your own key from [Google AI Studio](https://aistudio.google.com/apikey) and select **Test connection** to send a short test without lesson content. Set the learner’s CEFR level and the explanation language if needed. **Lesson language** explains in French. Each level from A1 to C2 has its own rules for what to correct first, what to leave alone and how far a reformulation may go. **Auto** estimates the level from the transcript. Replacements follow the selected region, and words from other French-speaking regions, such as *fin de semaine*, are not treated as errors.

- **Off** (default) keeps lesson text out of Gemini.
- **Manual** analyzes the current question when you click **AI suggestions** (sparkles). This also enables tracking.
- **Automatic** also analyzes in the background when you explicitly turn on **Track changes**. Click the sparkles to open the suggestions panel in either mode. Recording, editing, previewing, exporting and restoring a lesson never start analysis.

Results, including empty lists, are cached per question in IndexedDB. Changing the source, prompt, locale, level or explanation language can require fresh analysis. The sparkles reopen cached results. **Regenerate** requests a new set, including previously dismissed items. Only accepted changes appear in the PDF. Verify each **possible recognition error** before updating the source. A **correction** adds tracked markup and a **reformulation** adds an optional alternative below the text. Text alone cannot prove how a word was pronounced or distinguish many silent endings.

Analysis sends the current prompt, source transcript and relevant language settings to Google. Gemini receives no audio or other questions. Speech recognition has separate privacy settings. Avoid sensitive information. Google’s data handling and free quotas depend on your service and tier. [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) may be rate limited or incur charges on a billed project. ParlNote does not switch models on failure.

Preferences and pending suggestions survive a reload. The key is sent in the Gemini request header. By default it stays in page memory and is cleared on reload. **Remember API key on this device** stores an encrypted copy in IndexedDB separately from lessons. The browser also holds the decryption key. Anyone using the profile or scripts running on the same origin can access the credential. Use only on a private device. Uncheck to remove the saved copy and keep using the current key in this tab. Editing the key also turns off saving. **Clear API key** removes the saved copy, clears this tab’s key and cancels pending requests. Clearing session history leaves settings intact.

## Local sessions and recovery

Select the session title to rename it. **New Session** saves the current lesson and opens a blank one. Use **New page** for another question in the same lesson. **History** (`H`) lists sessions by last change. You can open, rename, delete selected sessions, or **Clear all** there—deletions require confirmation. A session is **Completed** when every question is in **Preview**; turning **Preview** off resumes work.

ParlNote saves changes to IndexedDB about 700 ms after typing stops and periodically during continuous edits. It also requests a save on page changes, preview, export, session changes and when the tab is hidden. Wait for **Saved** before closing. A sudden shutdown can lose recent changes. Reopening the same site restores the active question, all answers, annotations, timers and display modes. The microphone stays off and nothing is shared. Undo and redo start fresh when reopening a session. Recognition preferences are remembered separately.

Sessions stay in the current browser profile and site origin (scheme, host and port). The local database is unencrypted. Optional Gemini analysis shares the current question and transcript as described above. Clearing site data, private browsing or storage limits can remove or prevent saves. Keep a PDF of important work. PDF files cannot be reimported as editable sessions.

If local storage is unavailable, you can work in this tab and use **Retry** after restoring access or freeing space. If another tab changes the same session, save a PDF of your edits before choosing **Reload latest**. Reloading discards this tab’s unsaved edits. Sessions cannot be merged automatically.

## Development

ParlNote uses React, TypeScript, and Vite. It runs entirely in the browser and requires no application backend.

| Command | Purpose |
| --- | --- |
| `npm test` | Run unit tests for French text comparison, edit history, session storage, audio sharing, speech recognition, and Gemini suggestions. |
| `npm run test:browser` | Run Playwright tests in desktop Chrome on port 5185 with simulated speech. Print samples go to `test-results/`. |
| `npm run build` | Check TypeScript types and build the production frontend. |

GitHub Actions runs all three on `main` and on every pull request.

To check a real microphone, say two short phrases. Edit the first while dictating a third, then verify that the edit and the new phrase both remain.

The [development roadmap](ROADMAP.md) describes the design and the checks behind it.
