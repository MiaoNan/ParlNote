# ParlNote v0.1 development roadmap

**Current stage — Online lessons.** ParlNote can transcribe a meeting window, a browser tab or the whole computer besides the microphone. The feature is built and tested in Chrome on Linux. The [checklist for macOS and Windows](MEETING_AUDIO.md#checklist-for-a-real-computer) is still open. See [README.md](README.md) for usage and local storage limits.

## Completed classroom features

- [x] Transcribe shared audio. Choose the source in the recording toolbar, see its level, keep it across questions, and recover when sharing or recognition ends.
- [x] Save, restore, open, rename and delete local sessions. Preserve structured speech records, teaching edits, display modes and clocks. Check revisions across tabs and fall back to memory when storage is unavailable.

- [x] Remove the **Reformulate** button. During review, typing over selected text opens a floating window for a reformulation. Mark just the selected words and display the editable purple alternative directly beneath them. Selecting text alone changes nothing. During dictation, edits still fix the transcript.
- [x] Simplify recording controls so **Pause** and **Stop** never appear together. Keep a clear way to resume recording or move into review.

## Recommended approach

Build the manual editing path first. It gives the teacher a working correction workflow even on a machine without speech support. Connect recognized text to the same continuous document. Prove the editor stays stable during speech before polishing the print handout.

Use one React application in TypeScript with Vite, Tailwind CSS, Lucide React, native Web Speech and jsdiff (`diff`). Select compatible stable releases and record them in a dependency lockfile when implementation begins. Use React state and a reducer for the session, small pure functions for comparison and projections, and Vitest for logic tests. Keep speech events and browser printing at the edges.

### Information flow

1. **Input.** The Web Speech adapter asks the browser to listen to its default microphone, or to a shared audio track. No media recorder or duplicate microphone stream is needed. The audio layer asks for the track, checks what it holds and releases it. It knows nothing about recognition, so another recognizer can use the same track later. The adapter owns recognition capability checks and browser callbacks. It emits status, interim text, final text and errors. A fake adapter can supply the same events in tests.
2. **Recognition lifecycle.** The recording controller tracks user intent, run identity, active listening time and cleanup. Handle changed results from `resultIndex`, accounting for the interim tail shrinking. Deduplicate final events by session, run and result index. Identical words at separate indices are legitimate. Finish the previous run before starting another. With a shared track, the adapter restarts recognition itself and reports one run. Invalidate stale callbacks and pending setup promises on reset.
3. **Transcript.** Store the verified document, speech source records and separate correction and reformulation layers. Edits within each layer are non-overlapping. Undo and redo reapply newer final speech results to earlier snapshots.
4. **Editor.** Keep the input mounted during dictation, preserving selection and scroll while appending text. During review, use one editable document with inline annotations. Exclude deletion marks when reading the teacher's edited text. Place reformulations outside the editable element so vertical caret movement skips them. Keep the caret in the editable wording. Open the reformulation window when the teacher types over a selection, never when a selection changes.
5. **Comparison.** Split French words with `Intl.Segmenter` and align them with jsdiff's `diffArrays`. Compare Unicode NFC copies while retaining raw text. Then compare the spacing between the aligned words. Check apostrophes, hyphens, punctuation and spacing against the fixtures. Keep changes as text spans. Always compute them from verified and latest corrected text. Bypass diffing for reformulations.
6. **Presentation and export.** Offer Original and Corrections. Each reformulation refers to a selection in the corrected wording. Preview locks the current question and shows its marked text with any alternatives. Print every question that has text from a snapshot. Use print CSS and the browser dialog.
7. **Session storage.** Load the active session before mounting the editor. Overlay the current reducer state on the question list, debounce saves by 700 ms and checkpoint continuous input within four seconds. Flush pending edits when leaving a question, exporting or hiding the page. Waiting for final speech results precedes a session switch. Page shutdown is best effort.
8. **Recovery and conflicts.** The `parlnote` database (version 1) has a `sessions` store keyed by ID with an `updatedAt` index and a separate `settings` store for the active ID and recognition preferences. Each save compares the revision and writes in one transaction. A conflict requires an explicit reload. Invalid rows stay intact. Retry can transfer temporary sessions from memory when storage becomes available.

### Current state

| Record | Fields and invariants |
| --- | --- |
| Practice session | Stable ID, schema version, revision, title, language, creation and update times, active question index and ordered questions. Completed when all questions are in preview. |
| Question | Stable ID, document, editing mode, preview and display preferences, example flag, warning, elapsed time and listening time. |
| Transcript | Continuous verified text and source events with immutable original transcript, ID and relative timestamp. Each source has a working start and end in the document. |
| Educational edit | Offsets in verified text for corrections or in corrected text for reformulations, the current replacement string and the teacher's intent. Compute sentence boundaries independently of microphone events. A later edit replaces only the matching intent on that passage. |
| Transient state | Recognition instance, shared tracks, run identifiers, capability status, live hypotheses, focus, follow mode and undo stacks stay outside the session record. Exclude them from print data. |

This boundary lets another recognizer deliver the same events later. The editor only needs document text and teacher actions. The storage repository owns IndexedDB access. No synchronization service is required.

### Directory structure

```text
src/
  main.tsx                 React entry point
  App.tsx                  Lesson workspace and toolbar composition
  session/                 Model, autosave, session state, title and history
  storage/                 IndexedDB initialization and session repository
  audio/                   Sources, screen capture checks and level meter
  speech/                  Web Speech adapter, controller and recording controls
  transcript/              Document edits, reducer, history and view projections
  editor/                  Continuous input, review markup and scroll behavior
  comparison/              French word comparison and marked text rendering
  export/                  Print snapshot, handout and print CSS
  styles.css               Screen styles and Tailwind entry
tests/
  fixtures/                French examples and a simulated recognizer
  comparison.test.ts       Changed spans and French boundaries
  transcript.test.ts       Actions, undo, projections and handout
  speech.test.ts           Capability checks, interim text, final results and restarts
  capture.test.ts          Shared audio, refusals and cleanup
```

## Source review and design choices

The links point to the implementations reviewed. These are design references. Only jsdiff is proposed as a runtime dependency from this list.

| Reference | Observation and implication for ParlNote |
| --- | --- |
| [react-speech-recognition](https://github.com/JamesBrill/react-speech-recognition/blob/849a908a8317e7e56739d937faf51be347c631b0/src/RecognitionManager.js#L105-L187) | Its manager distinguishes intentional disconnects from continuous restarts and handles final and interim results. Keep that distinction, use explicit recovery after interruption and give each final result an independent identity. |
| [Addpipe Web Speech demo](https://github.com/addpipe/Web-Speech-API-SpeechRecognition-Demo/blob/6ba8a89b1d5eed31ae3d479cf815fd59cbb90e6f/js/main.js#L925-L1010) and [language pack handling](https://github.com/addpipe/Web-Speech-API-SpeechRecognition-Demo/blob/6ba8a89b1d5eed31ae3d479cf815fd59cbb90e6f/js/main.js#L1280-L1322) | Restarts reset result indices. The demo tracks offsets and checks local availability. Use a fresh run ID for each start, require verified local support in local mode and omit audio storage. |
| [Transformers.js real-time Whisper](https://github.com/huggingface/transformers.js-examples/blob/204b0948e88cd2bdc046316e78b754359653caea/realtime-whisper-webgpu/src/worker.js#L45-L141) | The worker sends progress and recognition updates to the UI. Keep provider-specific work behind an event interface. Defer model downloads, WebGPU and workers. |
| [jsdiff word comparison](https://github.com/kpdecker/jsdiff/blob/96bd4f241cb43408913d5000b2d591c499fccad9/src/diff/word.ts#L27-L125) and [array comparison](https://github.com/kpdecker/jsdiff/blob/96bd4f241cb43408913d5000b2d591c499fccad9/src/diff/array.ts) | Word tokenization handles surrounding spaces specially and accepts a segmenter. It never reports a change of spacing, so ParlNote aligns the words itself. Test changed words separately from clean text fidelity. |
| [Parlons français](https://github.com/choubari/parlons-francais/blob/8f68af894c9fd704cf8e90010a561bade5eb6263/src/components/CallExperience.tsx#L332-L370) | A learner's turn can carry visible feedback while conversation continues. Attach teacher edits to stable IDs, mark only the changed words and avoid unconditional scrolling. |
| [Cambly Speaking Review](https://github.com/sydowma/cambly-speaking-review/blob/18cf69a889a036632395eec6c99037350ddeadf2/web/src/components/TranscriptPane.tsx#L21-L82) | Timestamped rows associate feedback with segment IDs. Retain the compact time gutter and place the teacher's edit directly in the row. |
| [Rescript follow behavior](https://github.com/wassgha/rescript/blob/df133f32cded14348dd2c64bc2ad64da6ea4040d/hooks/useTranscriptPlayheadFollow.ts#L97-L155) and [text selection](https://github.com/wassgha/rescript/blob/df133f32cded14348dd2c64bc2ad64da6ea4040d/components/TranscriptTextLayer.tsx#L104-L149) | User scrolling can suspend following. Give the teacher control over returning to live text. A per-segment textarea keeps selection local without a media timeline. |

## Delivery sequence after approval

| Milestone | Work | Evidence to proceed |
| --- | --- | --- |
| 1. Session and manual transcript | Set up the local toolchain, tests, workspace, clocks, manual add, edit, delete and reset. | A teacher can create a short lesson without microphone access. Empty input is rejected and deletion is reversible. |
| 2. Teaching workflow | Implement the three edit intents, baseline review, comparison, keyboard behavior, undo, question navigation and read-only review. | All eight French examples pass. Repeated corrections compare to the verified text. Changing a baseline and undoing it restores both prior values. |
| 3. Live dictation | Add Web Speech, local pack checks, processing disclosure, controls, event handling and scroll protection. | The critical editing scenario passes with simulated events and is exercised in desktop Chrome. A local-mode failure never starts browser-service recognition. |
| 4. Handout | Add the snapshot and dedicated A4 print layout. | Check a saved PDF, including page boundaries, accents, color and grayscale. No draft, control or interim content leaks into print. |
| 5. Lesson rehearsal | Run a full lesson, including recovery and reset. Review keyboard usability, long documents and browser-specific limitations. | Record the tested Chrome version, platform, available recognition modes and remaining limitations. Run unit tests, type checking and production build. |

## Verification plan

| Method | Checks |
| --- | --- |
| Automated comparison | Use [all eight fixtures](REQUIREMENTS.md#7-acceptance-examples), punctuation and Unicode variants. Assert the unchanged context and changed words. Verify that reformulation bypasses deletion markup. |
| Automated state and history | Test empty input, baseline changes, corrections alongside reformulations, protected deletions, undo after new arrivals, Preview and Edit, independent question histories and the handout. |
| Local recovery | Use fake-indexeddb for serialized writes, revision checks, deletion and retry. Test reloads, reopening, conflicts, invalid data, storage failures and speech transitions in Chrome. |
| Simulated recognition | Test permission denial, missing API, unavailable or downloading pack, rejected setup, changing interim results, multiple finals in one event, repeated text, repeated event, Stop and **Export PDF** with a late final, stale callbacks after reset, unexpected end, resume and clock accounting. |
| Shared audio | Use real tracks and Web Audio with a simulated picker and recognizer. Test each source, refusals, cancellation, silence, restarts, a lost source, page changes and cleanup. Run Chrome's own capture with its test source. Follow the [manual checklist](MEETING_AUDIO.md#checklist-for-a-real-computer) on macOS and Windows. |
| Desktop Chrome | Use the real microphone where available. Try permission denial and recovery. Verify privacy labels before capture. Edit an earlier phrase as speech appends. Check focus, caret, selection and scroll. Undo the edit and verify later phrases remain. Stop, correct in place, then type over a selection to reformulate. Start one with an accent, using a dead key and the accent menu on a Mac. Repeat with 1,000 sentences. |
| Print review | Check an empty question, one page, multiple pages, an entry taller than a page, grayscale, long titles and accented text. Print from the middle of a long transcript and check the first and last rows. Inspect print preview and the saved A4 PDF. Confirm canceling print leaves the session usable. |

The example has automated unit and Chrome coverage, including simulated speech while editing and A4 print checks. Real microphone performance and language pack installation still require a device trial.
