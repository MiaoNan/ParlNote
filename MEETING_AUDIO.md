# Transcribing a meeting

ParlNote can transcribe the sound of an online lesson. The student joins the meeting as usual and needs nothing else. This page covers setup, limits, troubleshooting and the checks that still need a real computer and a real meeting. The [README](README.md) has the short version.

## Audio sources

| Source | What is transcribed | When to use it |
| --- | --- | --- |
| **Microphone** | Your default microphone | The student is in the room. This is the default. |
| **Meeting Audio** | All sound of one application, from every window it has open | Zoom, Microsoft Teams, Tencent Meeting and other desktop applications |
| **Browser Tab** | The sound of one tab | Google Meet, Zoom or Teams in the browser |
| **System Audio** | Everything the computer plays, including notifications, music and other applications | The other two don't work on this computer |

Only one source is active at a time. ParlNote never changes the source, or the recognition mode, by itself. A meeting's sound normally holds the other people and not your own voice. ParlNote does not tell speakers apart.

## What you need

- Current Chrome on macOS 15 or later, or on Windows 11. Other browsers can use the microphone or typed input.
- On a Mac, permission for Chrome under **System Settings**, **Privacy & Security**, **Screen & System Audio Recording**. Restart Chrome after you change it. A browser tab needs no permission.
- The agreement of everyone in the meeting.

ParlNote asks the browser what it can do and checks what it receives, so no version number is built in. These are the versions we know of:

| Chrome | What it adds |
| --- | --- |
| 135 | Recognition can use shared audio |
| 146 on Windows 11, 150 on macOS | The sound of one application, without the rest of the computer |
| 151 | On-device recognition goes on through long silences |
| 152 | Audio is already turned on in the dialog |

## Setup

1. Choose the source beside the recording button, then the recognition mode.
2. Select **Start recording**. The first recording may install the language pack.
3. In Chrome's dialog, choose the meeting window, the tab or the screen. Turn on its audio, then share. Recording has started when the button shows the pause sign.
4. The bars beside the clock move when sound arrives, and the line below the toolbar says **Audio detected**.

**Pause** ends the transcription and opens the review. The window stays shared but silent, so **Resume** and the next question don't ask for it again. **Stop sharing** ends that too, and so do a change of source, **New Session**, and opening another session. Chrome shows its own sharing bar the whole time.

## Privacy

- Nothing is captured until you select the recording button and choose something in Chrome's dialog.
- Chrome requires a picture along with the sound. ParlNote asks for a small one and never shows, reads or stores it.
- No sound is stored or sent to a ParlNote server. There is none. With **Browser service**, Chrome may send the shared sound to its speech provider, as it does with the microphone.
- After a reload, ParlNote remembers which source you chose. It never starts sharing by itself.

## Limits

- Where Chrome can't separate the meeting from the rest of the computer, it offers the sound of the whole computer instead. ParlNote refuses that for **Meeting Audio** and suggests the other sources.
- Choosing a Chrome window as the meeting shares every tab of that browser. Use **Browser Tab**.
- **System Audio** follows the default output device. A meeting that plays on another device is not heard.
- The browser service ends after eight seconds of silence and after five minutes. ParlNote starts it again with the same audio. A word at the seam can be lost. **On-device only** is the better choice for a long lesson.
- After three failures in a row, ParlNote stops and says why.
- On-device recognition doesn't confirm the last phrase when it is stopped. With shared audio, ParlNote keeps what it last showed, so check the end of the text.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| **No audio was shared** | Try again and turn on audio in Chrome's dialog. If the option is missing for a window, use **Browser Tab** or **System Audio**. |
| **No audio detected** | Check that the student is speaking and that you hear them. Then select **Share again** or another source. Once sound has arrived, a silence counts as a pause and these buttons don't appear. Select **Stop sharing** and record again instead. |
| **Audio muted by the browser** | Check the sound in the meeting. Then select **Share again** or another source. |
| **Audio sharing ended** | The window or tab was closed, or someone selected **Stop sharing** in Chrome. Your text is safe. Record again to choose the audio. |
| No windows in the dialog, on a Mac | Allow Chrome in System Settings, then restart it. |
| Sound is detected but no text appears | Check the recognition language. Try the other recognition mode. |
| You no longer hear the meeting | ParlNote doesn't change what you hear. Check the output device in the meeting application. |

## What has been checked

| Check | How |
| --- | --- |
| Source rules, refused and canceled sharing, restarts, last words, cleanup, page changes, silence notice | Automated tests with a simulated picker and recognizer, on real browser tracks and real Web Audio |
| Chrome's own capture for a window, a tab and a screen, and the check that keeps older browsers away from the microphone | Automated tests in Chrome, with its built-in test source |
| French speech from a shared tab, on-device and with the browser service, through Stop, the next question and a closed tab | In Chrome 159 on Linux, with a public domain recording |
| Chrome's real dialog: a tab, with ParlNote staying in front; a window that offers only the sound of the whole computer; **System Audio**; **Stop sharing** in Chrome | In Chrome 159 on Linux |
| Everything in the list below | **Not yet.** It needs a Mac or a Windows computer and a meeting application |

Firefox, Safari, mobile browsers and ChromeOS are not supported for shared audio.

## Checklist for a real computer

Use a test meeting with someone who has agreed, or a second device that plays a French recording. Never use a real lesson for this.

| Platform | Application | Source |
| --- | --- | --- |
| macOS | Zoom | Meeting Audio |
| macOS | Microsoft Teams | Meeting Audio |
| macOS | Tencent Meeting | Meeting Audio |
| macOS | Google Meet | Browser Tab |
| macOS | Any application that plays sound | System Audio |
| Windows 11 | Zoom | Meeting Audio |
| Windows 11 | Microsoft Teams | Meeting Audio |
| Windows 11 | Tencent Meeting | Meeting Audio |

Note the Chrome version, then answer for each row:

1. Does Chrome's dialog offer to share audio, and is it already turned on?
2. Does ParlNote accept the audio, without the line "Chrome did not confirm which sound"?
3. Do the bars move when the other person speaks?
4. Does French text appear with **On-device only**? With **Browser service**?
5. Does it work with headphones, and after you change the output device?
6. Can you still hear the meeting normally?
7. Does transcription go on after 30 seconds of silence?
8. Does **Resume**, and the next question, work without Chrome's dialog?
9. Does Chrome's **Stop sharing** end the recording and keep the text? Does closing the meeting window?
10. Does the sharing bar disappear after **Stop sharing** in ParlNote?
11. After you share a browser tab, does ParlNote stay in front?
12. Is the text still complete after 30 minutes with ParlNote behind the meeting window?

Then check that only the chosen sound arrives:

1. Play a recorded French sentence in the meeting.
2. Say a different sentence into your own microphone.
3. Only the first sentence may appear.
4. Play something else in another application.
5. With **Meeting Audio** and **Browser Tab** it must not appear. With **System Audio** it will.
