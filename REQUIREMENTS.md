# ParlNote v0.1 requirements

**Status** — The [runnable example](README.md) covers the core speaking and correction workflow. Local session history, editable titles and recovery are available. The continuous editing workflow in section 4 supersedes the initial timestamped list design. This document describes the broader v0.1 target.

## 1. What a successful lesson looks like

One person opens a local React app in desktop Chrome, speaks French into their own microphone, or shares the sound of an online lesson, and edits earlier phrases while new ones arrive. The teacher can fix a recognition error without attributing it to the learner, show exactly which words changed in a grammar correction, or offer a more natural expression. The finished handout works in color and grayscale. The same editing and export workflow is available with typed input alone.

**Critical acceptance scenario.** While recording, change a word at the beginning of the document and select it. Receive an interim update and two final results. Both new phrases must appear exactly once at the end without changing the selection, focus or scroll position. Undoing the teacher edit must keep the two phrases. Stop listening, delete a word in the document and type another in its place. Revision marks appear immediately in Corrections. Type over a selection. The reformulation window shows just the selected words from the corrected transcript. Selecting text alone never opens it.

## 2. Boundaries

- One teacher, one active session per tab. Keep sessions locally in IndexedDB and detect conflicting edits across tabs. Run through a local Vite development server. Use English for the interface, project documentation, code and comments. Learning content is French.
- No account, registration, invitations, role system, concurrent users, synchronization, backend, server database or cloud deployment.
- No stored audio or video, speaker identification, AI corrections or suggestions, pronunciation scoring, analytics, question banks, payments or Word export. No paid API, API key or subscription.
- The app needs no application server beyond serving its local files. Browser speech services can have separate network requirements. The processing choice below must be visible before listening.

## 3. Decisions for review

These are recommended defaults. The remainder of this document uses them to make the expected behavior testable.

| Question | Proposed behavior |
| --- | --- |
| May users opt in to a browser service that could send audio off the device? | Default to **On-device only**. Offer **Browser service** only by explicit selection with a warning. If all remote processing is forbidden, omit that option. Some machines will then have manual input only. |
| Can the same sentence have both a correction and a reformulation? | Yes. Store them independently. Start a reformulation from the corrected wording, without revision marks. Clearing the alternative leaves the correction in place. |
| What happens if the teacher changes an already annotated baseline? | Maintain the positions of unaffected annotations. Remove an overlapping annotation when its baseline changes, with a visible warning and undo available. |
| What does duration measure? | Count time spent on the current question outside preview from first listening, typing or review edit. Loading or clearing the example does not start it. Include editing and the time between recordings. Keep a separate listening timer. Sum the included question durations for the handout. |

## 4. Workspace and editing

| Area | Expected interaction |
| --- | --- |
| Top toolbar | ParlNote, French locale, **Previous page**, question number, **Next page**, undo, redo and **Export PDF**. Show the editable title, save status, **New Session** and **History**. |
| Recording toolbar | One recording button at a time: **Stop** while starting or listening, otherwise **Resume** if the question has recorded time or **Start recording** if not. While choosing audio to share, stopping or installing a language pack, it is disabled and shows that state. Listening time, audio source and recognition mode. With shared audio, show its level beside the time and one line below the toolbar that says what is shared. Put the short-phrase hint beside the recognition mode without shifting the editor. Default to French (France), `fr-FR`. Recheck availability before each start. |
| Document | A single, directly editable text area. Keep recognition timestamps internal. Fixes and corrections never require an edit panel, a selection dialog or a separate save step. Only a reformulation opens a floating window. |
| Live text | Show pending speech in a subdued, read-only footer. Append only final results, with natural spacing. Preserve manual line breaks. Follow the end only while the user is there. Offer **Jump to latest** when the teacher is reading above. |

Use a quiet light background, dark text, generous line spacing and subtle dividers. Reserve red and green primarily for edits. Provide visible focus, keyboard access and text labels for status and icon actions.

### Editing in place

1. A new session starts with an empty field. Allow speech, direct typing, paste and an optional example. Enter inserts a line break. No microphone is required for manual practice.
2. During dictation and after an interruption, all typing means **Fix transcript**. Preserve the browser's original recognition results internally. Capture edits update the verified wording immediately.
3. **Stop** ends dictation and activates review. Switching from **Fix transcript** to **Correct** does the same for manual input and after an interruption. The two modes are one switch, shown whenever the question has text and is not recording. **Resume** returns to dictation. Default to **Correct**. The teacher can type, erase or replace text at the caret in the same document. Deleting or cutting a selection is also a correction. Typing or pasting over a selection starts a reformulation. Selecting a range alone does not open another input or change content.
4. Use sentence boundaries for corrections and exact selections for reformulations, independently of recognition events. One sentence can span many results. One result can contain many sentences. Changing the editing mode affects subsequent typing. Preserve the verified sentence and the edits on unrelated sentences.
5. **Cmd/Ctrl+Z** and **Cmd/Ctrl+Shift+Z** undo and redo teacher actions. In the reformulation window, they apply to its text box, and a saved reformulation is one step. New speech preserves both later arrivals and redo history. Returning a sentence to its verified wording removes the mark. Save the current document locally. Undo and redo stacks reset when a session is reopened.
6. **Preview** stops listening and locks the question, including undo and redo. It shows the **Original / Corrections** switch to the left of **Edit**. **Edit** returns to **Fix transcript** if preview started there. Otherwise, and after a dictation, it returns to **Correct**. Both states allow reading, export and navigation.
7. **Next page** opens the next question or creates a blank question at the end. **New page** stays visible in the recording toolbar on blank pages, during dictation, while editing and in preview. It creates a blank question at the end. **Previous page** is disabled on Question 1. Stop listening and collect pending final results on the departing question. Preserve each question's text, annotations, undo history, timing and preview state.

### Session recovery

Restore the active session, question, timers, preview state and recognition preferences before enabling editing. Leave the microphone off and share nothing. Save finalized speech and structured edits without audio or interim guesses. **New Session** saves the previous session and starts a blank one. **History** shows the latest changes first and supports opening, renaming and confirmed deletion. A session is complete when every question is in preview. Keep editing and export available when storage fails. Offer retry and warn before discarding any local edits to resolve a revision conflict.

### Reformulation window

1. Show just the selected wording above a field containing only the proposed alternative. Ignore tracked deletions and surrounding whitespace. Place the caret after the typed or pasted text. Keep the first character, including an accent typed with a dead key.
2. **Done**, Enter, or moving focus out of the window saves. Shift+Enter adds a line break. Esc discards. Switching to another browser window keeps it open. **Preview**, **Fix transcript**, page navigation, undo and export include what was typed.
3. Saving blank text removes the alternative. Saving the corrected wording stores nothing. Typing over a selection that overlaps an existing alternative edits it directly, keeping its range when the selection stays within it, expanding the range when the selection extends beyond it, and merging multiple overlapping alternatives into one. Separate phrases in one sentence can each have a suggestion.
4. Click a saved alternative, or focus it and press Enter or Space, to edit it. Alternatives are read-only in **Original** and after **Preview**.
5. Place the window next to the selection inside the viewport. Highlight the selection while editing and keep a visible mark after saving. Return focus to the document on closing.

### Three distinct intentions

| Action | What changes | What the learner sees |
| --- | --- | --- |
| **Fix transcript** | Update the verified text. Preserve the original recognition result internally. Resolve any existing edit as described in section 3. | If the recognizer heard *Je vais à Paris.* but the student said *Je vais à Bordeaux.*, only Bordeaux appears. The fix itself never counts as a learner error. |
| **Correct** | Save the teacher's final wording. Compare it to the current verified text each time. | Protect red strikethroughs from deletion. Underline additions in green. A replacement shows the removed words first. Unchanged words keep normal styling. |
| **Reformulation** | Save an alternative independently of any grammar correction. | Place the green alternative under the marked words, reserving space between lines. Arrow keys in the transcript skip alternatives. The sentence and its correction marks stay as they are, without striking through the original. |

Keep teacher undo history separate from educational content. A baseline fix can be undone but never appears as a tracked mistake. Saving text equivalent to the baseline clears a redundant annotation. Do not store typing history as lesson content.

Mark a change of spacing like any other addition or deletion, alone or beside changed words, on screen and in the handout. Show a space as ␣ and a line break as ↵ inside the mark. A line break removed on its own no longer breaks the line. Two cases are not changes of spacing. A space that comes with an added, removed or replaced word or punctuation mark belongs to it. One kind of space in place of another, such as a no-break space before *?*, reads the same and is never marked. When *?*, *!*, *:* or *;* gains or loses the space that French puts before it, that space has its own mark, even if the word before it changes or another of these signs replaces it. Composed and decomposed accents also read the same. Keep the exact characters of both versions. **Delete** and **Enter** beside a protected deletion act on the text behind it.

### Display modes

Review always shows **Corrections**. After **Preview**, **Original** displays the verified wording and **Corrections** shows the correction marks alongside any saved alternative. Both are read-only. For *Je vais à le cinéma.* corrected to *Je vais au cinéma.*, selecting *au cinéma* opens the window with just *au cinéma* when typing starts.

## 5. Speech, privacy and recovery

- Detect both `SpeechRecognition` and `webkitSpeechRecognition`. Request microphone use only after user action. Use continuous recognition and interim results where supported. The app never records audio files or retains raw audio. It captures the sound of other applications only as described under [Shared audio](#shared-audio).
- **On-device only** requires a supported `processLocally` setting and a positive local capability check for the selected locale. Use [language availability](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/available_static) with local processing required. Check dictation support where available. Set local processing before every start, including resume. If support is missing, blocked, uncertain or fails, keep the microphone off and offer retry or manual entry. Never switch to a remote service automatically.
- For `downloadable`, offer explicit [language pack setup](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/install_static) and explain the possible download. For `downloading`, show progress status and allow rechecking. Recheck after setup. Start only when `available`. Handle `unavailable`, rejected setup and missing methods without losing content. Language pack availability on a specific machine requires runtime verification.
- **Browser service** must say “Audio may be sent to the browser's speech service and may require internet access.” The browser chooses the processing location in this mode. Do not promise offline operation or provider retention behavior. See [MDN on recognition processing](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).
- Show starting, listening, stopping, stopped, interrupted and unavailable states as applicable. Accumulate listening time only while listening. Stop requests an orderly stop, accepts any final results from that run until it ends and clears remaining interim text. Stop during starting cancels the start. Resume starts a fresh run in the same session and retains earlier segments.
- On permission denial, missing microphone, unsupported language or browser, network error, silence timeout or unexpected end, show a specific explanation and recovery action. Preserve finalized text and drafts. Prefer explicit resume after an interruption. Only shared audio restarts by itself, as described below. Avoid restart loops and repeated permission prompts. No guarantee that the browser will finalize the last words before stopping. See [Web Speech API lifecycle](https://webaudio.github.io/web-speech-api/) and [recognition errors](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognitionErrorEvent/error).
- Append each nonblank final result to the continuous transcript in arrival order. A final result may be a phrase or several sentences. Repeated phrases are valid. Replace or drop interim hypotheses as the [browser results](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognitionEvent/results) change. Never promote an interim guess just because recording ended, except with shared audio.
- After an error, wait up to four seconds for the browser to end the run before another can start. If a stop fails or takes longer than four seconds, warn that the last phrase may be incomplete. Keep the warning with its question, even in preview, until the text is edited or listening starts again. If a page change caused the stop, also show it on the new page and name the question.

### Shared audio

- Offer **Microphone** (the default), **Meeting Audio**, **Browser Tab** and **System Audio**. Remember the choice as a preference. Changing it keeps the text, feedback, clocks and undo history. Only one source is active at a time.
- Open the browser's picker only when the teacher selects a button that starts recording. Before that, ask them to make sure that everyone in the meeting has agreed. For **System Audio**, also say that every other sound is included.
- Request the sound of one application for a meeting. Refuse the sound of the whole computer there, and offer **System Audio** as a separate choice. If the browser doesn't confirm what is shared, say so. Never change the source or the recognition mode for the teacher.
- Pass the shared track to every start of recognition. Before the picker opens, check without starting recognition that the browser accepts a track. Otherwise it would open the microphone.
- Restart recognition on the same track when silence or the service ends it. Give up after three failures in a row, with the reason. The microphone still waits for **Resume**.
- Keep the last interim text when a run ends. On-device recognition never makes it final, and the end of each answer would be lost.
- **Stop** keeps the audio shared but disabled, so that **Resume** and other questions need no new picker. Always show that it is still shared, with **Stop sharing** beside it. Changing the source, leaving the session and closing the page release every track.
- When sharing ends in the browser, collect the last words, keep all content and wait for the teacher.
- Show the level of the shared sound. Recognized words count as sound. If none arrives within about twelve seconds of the first recording, say so once and offer to share again or switch. Later silence is a student who is thinking. Offer the same whenever the browser mutes the track.
- Never show, read or store the shared picture. Never play the shared sound.

## 6. Print handout

**Export PDF** opens the browser print dialog directly. The button's tooltip is a reminder to select **Save as PDF**. If listening, stop and wait for pending finals before taking the snapshot, then leave the question in review. The browser's own print command gives the same handout. Canceling the dialog preserves the document. Resume listening only on user action.

- Include every finalized passage in chronological order, even outside the current viewport, with its current corrections and reformulations. Exclude interim text and undo history. Disable **Export PDF** while no question has text.
- Include every question that has text. Preserve question numbers. Include title, local lesson date, duration, available speech timestamps and a short legend. Show grammar marks and a clean line labeled **Corrected** alongside any labeled reformulation. Print unchanged sentences once. A sentence shows the time of the first spoken phrase it holds words of. A sentence typed inside a phrase shows the time of that phrase. Other typed sentences and the example show none.
- Target A4 portrait with approximately 18 mm margins, readable type, French accents, preserved line breaks and no app controls. Keep short entries together and allow oversized entries to flow across pages. Request color preservation and retain line decorations and labels in grayscale. Browser print settings can override color and paper choices. See [print styles](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Media_queries/Printing) and [color handling](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/print-color-adjust).

## 7. Acceptance examples

Use these pairs as automated comparison and transcript fixtures. Test the exact stored strings as well as the displayed change spans. For a move, either minimal alignment is acceptable if the surrounding wording stays unmarked.

| Case | Verified utterance | Teacher version | Expected emphasis |
| --- | --- | --- | --- |
| 1. Replacement | Je vais à le cinéma. | Je vais au cinéma. | Delete “à le”, insert “au”. |
| 2. Insertion | J'ai acheté beaucoup fruits. | J'ai acheté beaucoup de fruits. | Insert only “de”. |
| 3. Deletion | Je regarde à la télévision. | Je regarde la télévision. | Delete only “à”. |
| 4. Auxiliary | Hier, j'ai allé au marché. | Hier, je suis allé au marché. | Replace “j'ai” with “je suis”. |
| 5. Multiple | Hier, j'ai allé à le marché et j'ai acheté beaucoup fruits. | Hier, je suis allé au marché et j'ai acheté beaucoup de fruits. | Mark the first auxiliary, contraction and missing “de”. Keep the second “j'ai”. |
| 6. Reformulation | J'ai beaucoup aimé le film. | Le film m'a beaucoup plu. | The alternative sits under the marked text. No deletion. |
| 7. Pronoun | Je vais aller y demain. | Je vais y aller demain. | Localize the move to “aller y”. |
| 8. Accents | Je suis alle a l'ecole. | Je suis allé à l'école. | Preserve “Je suis” and the period. Mark the changed accented words. |

Also cover punctuation, curly and straight apostrophes, hyphens, repeated words, composed and decomposed accents, multiline edits, identical text and sentence restructuring. See the [roadmap verification plan](ROADMAP.md#verification-plan) for cross-feature checks.
