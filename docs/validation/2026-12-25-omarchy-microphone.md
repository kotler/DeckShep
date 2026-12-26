# Omarchy microphone key trial, 2026-12-25

The owner tried the microphone key on a physical MK.2 with real speech, after
[building it](../OMARCHY.md#dictate-to-an-agent) from `a94b664`.

|               |                            |
| ------------- | -------------------------- |
| Omarchy       | 4.6.3-1                    |
| Hyprland      | 0.57.2                     |
| OpenDeck      | 2.14.3-1                   |
| Superwhisper  | 1.4.1-1                    |
| Claude app    | 19.56994.1-1 (installed)   |
| ChatGPT app   | 26.1218.51550-1 (installed) |

The owner reported that dictation worked for both Claude and ChatGPT. They did not say
whether that was in the desktop apps, in terminals or in both.

They also noted that the words go to the app in front when dictation stops, not to the one
where it began. Between two agents that is intended. They did not say whether it also
happened in a window without an agent, where the key should not stop dictation.

A log of Superwhisper's phase, read about ten times a second, shows six dictations in
that time. It holds no text and does not say which key or window was used.

| Recording | Microphone on | Until idle again |
| --------- | ------------- | ---------------- |
| 1         | 1.9 s         | 0.8 s            |
| 2         | 1.6 s         | 0.3 s            |
| 3         | 2.2 s         | 0.2 s            |
| 4         | 2.8 s         | 0.2 s            |
| 5         | 24.0 s        | 0.3 s            |
| 6         | 4.2 s         | 0.2 s            |

- The phases were `recording`, `stopping`, `transcribing` and `idle`. `delivering` was
  never seen, and `stopping` was missing twice, so both can be shorter than a reading.
- No guard process or Superwhisper command was left afterwards, and the plugin ran on
  without printing anything.

## Second trial

Later that evening the key said **No status** in the ChatGPT app, because the app had closed
its last chat with a status. `b845546` takes an idle app as ready once its hooks have
reported. It also gives each desktop chat a key. The isolated Hyprland sandbox passed on it
(80 passed, 0 failed, 1 known). It does not cover the microphone key.

The owner was asked to dictate in ChatGPT, use **Back to agent** and **Discard**, and let the
two minute limit run out. They answered "looks good" without naming the steps. The phase log
shows four dictations:

| Recording | Microphone on | Then         |
| --------- | ------------- | ------------ |
| 1         | 1.6 s         | transcribing |
| 2         | 3.7 s         | transcribing |
| 3         | 4.0 s         | transcribing |
| 4         | 120.2 s       | transcribing |

- The last one ended at the two minute limit, and its words were not thrown away.
- ChatGPT's hooks had reported before the first recording, so its status was known.
- No recording ended without `transcribing`, so **Discard** was probably not pressed.
- No guard process or Superwhisper command was left afterwards.

## Not covered

- Whether each press was a hold or a tap.
- Whether the words stayed unsent.
- Which of the recordings used **Back to agent**, if any, and giving the words to another
  agent.
- **Discard**, and so what Superwhisper does with a `cancel`.
- A plugin that closes while it listens, or a stop before the microphone is on.
