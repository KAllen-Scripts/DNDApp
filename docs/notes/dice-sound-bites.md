# Dice sound bites: where every sound comes from

Every nat 20 / nat 1 moment plays one sound bite, `packages/web/public/dice/clips/<moment id>.mp3`, mixed from real recordings on [Freesound](https://freesound.org). **Every recording is CC0 (public domain)**, so no credit is needed, but they're listed here anyway. The searches were filtered to CC0, and the sound pages were spot-checked.

Kenny asked for these on 2026-12-05 ("actual sound bites… put more effort in"). They replace the text-to-speech voice lines (PR #238) and are used instead of the synthesised sounds in `dice/sounds.js`. Those only play now if a bite can't load.

**Making them again.** The mixing script `mix.py` and the Freesound search script `search.py` are in the project files under `research/dice-sounds/`, with the finished bites in `samples/`. Each bite is a list of layers. A layer is a Freesound id, when it starts, its gain, and optionally how much of it to keep. The script trims each layer's leading silence, mixes the layers, compresses the mix, levels it to −15 LUFS, and writes an 80 kbps mono MP3. The script uses Freesound's HQ previews, which are fine for short bites. To change a bite, edit its layers in `mix.py` and run `python3 mix.py <out dir> <moment id>`.

The cloud sessions can only reach freesound.org and cdn.freesound.org because they were added to the environment's allowed hosts on 2026-12-05.

**Voice clips** were checked with an offline speech recogniser (Whisper via sherpa-onnx), because nobody here can listen. It heard "Let's go!", "Uh oh, stinky.", なに? (nani), バカ! (baka), おにいちゃん (onii-chan), せんぱい? (senpai) and うー (the "uwu").

| Moment | Recordings (Freesound id: title, by) |
|---|---|
| golden | [456966](https://freesound.org/s/456966/): Success Fanfare Trumpets.mp3, by FunWithSound; [444491](https://freesound.org/s/444491/): Short Choir, by Breviceps |
| dragonfire | [85568](https://freesound.org/s/85568/): DRAGON_ROAR.wav, by JoelAudio; [260554](https://freesound.org/s/260554/): Basic Fire whoosh, by LookIMadeAThing |
| heavens | [608892](https://freesound.org/s/608892/): Angel Reveal.wav, by MarknKris1996; [274121](https://freesound.org/s/274121/): Choir of Voices - Single Chord, by bone666138 |
| lightning | [475094](https://freesound.org/s/475094/): thunder3.ogg, by Josh74000MC |
| legendary | [427803](https://freesound.org/s/427803/): Cinematic Hit With Horns.wav, by DeVern; [182571](https://freesound.org/s/182571/): Short Crowd Cheer.flac, by qubodup |
| airhorn | [414208](https://freesound.org/s/414208/): Airhorn, by jacksonacademyashmore; [188488](https://freesound.org/s/188488/): Scream: let's go!, by unfa |
| party | [170583](https://freesound.org/s/170583/): Party horn.wav, by audiosmedia; [321937](https://freesound.org/s/321937/): Two Kazoo Fanfare.wav, by pel2na; [353923](https://freesound.org/s/353923/): yay.wav, by dr_skitz |
| shades | [71853](https://freesound.org/s/71853/): record_scratch.wav, by ludvique; [345086](https://freesound.org/s/345086/): OH YEAH LOW 4.WAV, by metrostock99; [212768](https://freesound.org/s/212768/): Bass Drop, by qubodup |
| jackpot | [361346](https://freesound.org/s/361346/): slot machine payout.wav, by jack126guy |
| energy | [320150](https://freesound.org/s/320150/): Wolf Whistle, by OwlStorm; [536335](https://freesound.org/s/536335/): Cartoon Kiss_cjohnstone.wav, by trijohnstone |
| doom | [668130](https://freesound.org/s/668130/): Dun-dun-duuuuun, by notKlaatu |
| shatter | [221528](https://freesound.org/s/221528/): Glass Break, by unfa; [448004](https://freesound.org/s/448004/): break-window.mp3, by Kneeling; [183500](https://freesound.org/s/183500/): Piano Cord.wav, by ecfike |
| knell | [76405](https://freesound.org/s/76405/): Old Church Bell.wav, by dsp9000 |
| cursed | [438989](https://freesound.org/s/438989/): Demonic Whisper, by Magnesus; [478934](https://freesound.org/s/478934/): evil laugh.wav, by kintana24 |
| trombone | [175409](https://freesound.org/s/175409/): wah wah sad trombone.wav, by kirbydx |
| fart | [555418](https://freesound.org/s/555418/): wet fart.mp3, by kuchtaa; [371562](https://freesound.org/s/371562/): Sitcom Laughter with Applause, Small Audience, by Kinoton |
| honk | [251611](https://freesound.org/s/251611/): Clown_Horn.mp3, by inplay; [468441](https://freesound.org/s/468441/): Honk! (Vintage Bicycle Horn), by Breviceps |
| bonk | [573047](https://freesound.org/s/573047/): Bonk Sound effect, by thecoolcookie17 |
| crickets | [543965](https://freesound.org/s/543965/): Cricket - Grillo, by Lunevix; [561013](https://freesound.org/s/561013/): Polite coughing, by TurboFool |
| poop | [445118](https://freesound.org/s/445118/): Cartoon - Splat!, by Breviceps; [504654](https://freesound.org/s/504654/): Uh Oh.mp3, by Ant103010 |
| skill | [534387](https://freesound.org/s/534387/): Bruh Sound Effect #1, by Autellaem; [353925](https://freesound.org/s/353925/): boo.wav, by dr_skitz |
| senpai | [555050](https://freesound.org/s/555050/): Senpai.mp3, by stephlyn377; [611780](https://freesound.org/s/611780/): Cute Anime Giggle Sound Effect, by DarkNightPrincess |
| powerup | [610361](https://freesound.org/s/610361/): Charge up, by BrickDeveloper171; [587193](https://freesound.org/s/587193/): explosion_big_02.ogg, by derplayer |
| uwu | [708541](https://freesound.org/s/708541/): girl says 'uwu', by rezidentevil; [611780](https://freesound.org/s/611780/): Cute Anime Giggle Sound Effect, by DarkNightPrincess |
| tentacles | [583831](https://freesound.org/s/583831/): Squelching Noises, by septalium1; [648533](https://freesound.org/s/648533/): Japanese Scream "Kyaa!!", by AyaDrevis |
| nosebleed | [478773](https://freesound.org/s/478773/): Anime Sounds.mp3, by aisakagremory (one line cut out); [271666](https://freesound.org/s/271666/): Tomato squish;wet.wav, by HonorHunter |
| nani | [234970](https://freesound.org/s/234970/): japanese - what?!.wav, by Reitanna; [411232](https://freesound.org/s/411232/): Sarcastic Dramatic Sound Effect, by Sean-TE0 |
| baka | [478773](https://freesound.org/s/478773/): Anime Sounds.mp3, by aisakagremory (one line cut out); [564230](https://freesound.org/s/564230/): Huge Slap in the Face, by njjjjjjjjjjjjjjjjjjjjjjjj |
