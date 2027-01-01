> Copy made on 31 December 2026. Edit the [live document](https://claude.ai/artifact/TSbtmZmkjJrQPgZBSSMzip), not this file.

# Playing the sphere in a shared room

Dec 31, 2026 · @Greg von Winckel

For January, play the sphere from one laptop through two wired speakers, with everyone in the same sound. Later in the series, surround the group with four speakers. Neither needs student phones to connect, keep time or know where they are.

This assumes 10 to 20 people in one room, which is a guess.

## Recommendation

**January: one laptop, two wired speakers.** The sphere page already produces stereo sound, so nothing new has to be built. Everyone hears one source, so nothing can drift out of time. Two speakers can place sound left to right across the front, but not convincingly behind people. Keep one pair of wired headphones at the laptop so students can take turns hearing the full sphere.

**Later: four speakers in a ring.** The added equipment is a sound interface with four outputs (one model is [$85](https://www.thomannmusic.com/behringer_umc404hd.htm?type=category)) and a second pair of speakers. The sphere needs a new four-speaker output, which has not been built. If the ring works by March, it could carry the April session, which is planned to be experienced from inside the sphere.

**Worth exploring alongside: phones as plates.** Give each phone one student’s recording and set it down somewhere in the room. The sound then really comes from that place, and people find it by walking. Nothing has to be tracked, because you chose where each phone goes.

## Your five questions

**Established** means a source or our own code shows it. **Likely** means it is my judgement.

**Can many phones share one sound environment?** Yes, with work.

- Established: research at IRCAM in Paris synchronized web pages across phones to within [1 to 10 ms](https://repository.gatech.edu/entities/publication/1f9d9d03-57b1-438d-a7b2-6a4f7c468119). One of their pieces had [about 60 players](https://cosima.ircam.fr/tag/collective-sound-check/).
- Established: phones also differ in how long they take to make a sound, so the IRCAM team [calibrated each device](https://lists.w3.org/Archives/Public/public-webtiming/2016Mar/0003.html). A [student thesis](https://theses.liacs.nl/pdf/2019-2020-TubergenJvan.pdf) that tried this in a browser missed its 10 ms target.
- Likely: slow, overlapping ion tones will forgive loose timing. Sharp strikes won’t, because clicks can split into two sounds at [about 5 to 10 ms](https://www.cmu.edu/dietrich/psychology/shinn/publications/pdfs/2001/2001jasa_litovsky.pdf).

**Can speakers around the room do it instead?** Yes, and this is the most dependable route for a group. Browsers can send sound to more than two outputs when the computer offers them. Someone [measured four in Chromium on Windows 11](https://github.com/xjmusic/Selector/issues/12) this month, but had not confirmed it on a Mac.

**Can a phone’s position in the room be found?** Not dependably from a web page. Apps can use radio ranging on some phones, but web pages can’t reach it. Placing phones on marked spots gives the same result for free.

**Can many headphones share one wireless signal?** Yes. Silent disco headphones do exactly this: one radio transmitter feeds every matching headset. A 25-headset rental is listed at [$215 for a day](https://www.quietevents.com/blogs/quiet-events-blog/silent-disco-rental-pricing-guide-2026), with shipping included. Students’ own Bluetooth headphones can’t be counted on, because no iPhone or AirPods can [join the shared Bluetooth broadcast called Auracast](https://auracast-news.com/learn/does-my-phone-support-auracast).

**Can those headphones be located for spatial audio?** No. Silent disco headsets only receive, so everyone hears the same mix and it turns with their head. Some AirPods report head movement, but only [to installed apps](https://developer.apple.com/documentation/coremotion/cmheadphonemotionmanager.md), and the page describes motion, not a place in the room.

## Options compared

Costs without a link are my estimates. Setup effort is my judgement.

| Option | What people hear | Delay | Added cost | Setup | iPhone and Android |
| --- | --- | --- | --- | --- | --- |
| Laptop and two wired speakers | One shared sound, left to right in front | Same for everyone | None if you have speakers | Low | Not needed |
| Laptop and four speakers | One shared sound from all around, best near the middle | Same source; about 3 ms more per metre from a speaker | [$85](https://www.thomannmusic.com/behringer_umc404hd.htm?type=category) interface, plus $100 to $300 for two speakers | Medium, plus new sphere output | Not needed |
| Silent disco headphones | Identical private mix, not tied to the room | Same for everyone; makers don’t publish it | [$215 a day for 25](https://www.quietevents.com/blogs/quiet-events-blog/silent-disco-rental-pricing-guide-2026) | Low | Not needed |
| Own phone, own wired headphones | A private sphere each person can turn inside | Each person starts separately | Adapters, about $10 each | Medium | Should work on both; not yet tried on a real phone |
| Phones as plates, started by hand | Real sources around the room | Loose, up to seconds | None | Low | Both; phone speakers have little bass |
| Phones as plates, shared clock | Real sources, in time together | [1 to 10 ms](https://repository.gatech.edu/entities/publication/1f9d9d03-57b1-438d-a7b2-6a4f7c468119) at best, after calibration | A small web server | High | Both, on dependable Wi-Fi |
| Own Bluetooth headphones | Private sphere, late | [144 to 274 ms](https://9to5mac.com/2019/12/22/airpods-latency-test/) on AirPods tested in 2019 | None | Medium | Both; delay also [drifts](https://developer.apple.com/forums/thread/679274) |

Avoid Bluetooth speakers for any sound that has to line up with another speaker or a picture.

## Finding a phone in the room

The accurate methods need an installed app, and the ones a web page can reach need a camera view or a lot of care.

| Method | Accuracy | From a web page? |
| --- | --- | --- |
| Put the phone on a marked spot | Arm’s length or better | Yes, on any phone; the person picks the spot’s number |
| Ultra-wideband radio | [About 10 cm](https://developer.android.com/develop/connectivity/uwb?hl=en) | No. Apps only, on some Android phones and [supported iPhones](https://developer.apple.com/jp/nearby-interaction/) |
| Wi-Fi ranging | [1 to 2 m](https://developer.android.com/develop/connectivity/wifi/wifi-rtt), with suitable access points | No. Android apps only |
| Bluetooth signal strength | [About 0.3 to 2.3 m](https://pmc.ncbi.nlm.nih.gov/articles/PMC7767154) in studies | No on iPhone, where [Safari has no Web Bluetooth](https://caniuse.com/web-bluetooth); impractical on Android |
| Phones chirping to each other | [10 to 14 cm](https://arxiv.org/pdf/1512.05103) with 5 or 6 phones in a noisy office | Possible in principle, but the studies used controlled setups. A research project, not a workshop tool |
| Camera and a printed marker | No figure found; likely good close up | [Yes](https://ar-js-org.github.io/AR.js-Docs/), while the marker stays in view |
| Browser AR tracking | No figure found; starts from wherever each phone began | [Chrome on Android only](https://caniuse.com/wf-webxr-ar) |

A phone can report which way it is pointing on both systems, once the person allows it. The sphere page already has a control for this, but it hasn’t been tried on a real phone.

## A 30-minute room test

You need a laptop, two speakers on cables, one pair of wired headphones, three or four phones and at least two people. Start with the volume low.

**Part 1: two speakers**

1. Put the speakers about 3 metres apart and stand the same distance back, in the middle.
2. Open the [sphere page](https://claude.ai/artifact/7454bQLyxbcwmAs9iTUixx) on the laptop, signed in, and press Play. It opens with an example.
3. One person closes their eyes. The other slowly moves “Around you” and stops at five places. The listener points each time, and you note the setting and where they pointed.
4. Repeat from the side of the room, then with headphones.

**Part 2: phones as plates**

1. Save one slow sound and one struck sound from the ion instruments as MP3s, and put them on the phones. This is for the test only. The sphere still plays from the text recording.
2. Set the phones on chairs around the room and start the slow sound on each by hand.
3. Walk among them. What happens when you stand still, or turn around? Then try the struck sound.

**What the results tell you**

- People point the right way from the middle: two speakers are enough for January.
- They only do so with headphones: still use the speakers for the shared sound, and let students take turns on headphones for direction.
- The slow sound feels whole without exact timing: phones as plates can go ahead with no shared clock.
- The struck sound falls apart: keep phones for slow sounds, and struck sounds for the speakers.

## Open questions

- How many students, how big is the room, and does it already have speakers?
- Do you own a sound interface with four outputs? If so, the four-speaker idea can be tried without buying one.
- Can students’ phones join the room’s Wi-Fi? This matters only for the phone options.
- Which students’ phones would be used? The sphere page currently needs a Claude sign-in and is private, so their phones can’t open it until it moves to the website with its own way of sharing recordings.
- Does the sphere make sound on an iPhone with the ringer off? The code has a workaround, but nobody has tried it on an iPhone.

Prices and phone support come from pages read on 31 December 2026, some as recently stored copies. The Auracast details come from a specialist news site, not from Apple. No sound was tested in a room for this comparison.
