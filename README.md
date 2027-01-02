# War Thunder Skin Maker and Manager

Paint War Thunder aircraft and tanks in 3D, sit in the cockpit and tape a poster to the glass, and keep the skins you have installed in order.

**[Download for Windows](https://github.com/CorruptedIndustries/War-Thunder-Skin-Maker-and-Manager/releases/latest)**: unpack the zip and start the app. War Thunder has to be installed. Windows may warn about an unknown publisher, because the app is not signed: choose "More info", then "Run anyway".

![War Thunder Skin Maker and Manager: an F/A-18D in the hangar, with all its skins beside it](docs/images/hangar.jpg)

| Painting | Adding pictures |
|---|---|
| ![An F/A-18D painted orange with black tiger stripes, the last stripe being drawn with the brush](docs/images/painting.jpg) | ![A photo being placed across the engine and tailplane of an F/A-18D, with handles to turn and resize it](docs/images/pictures.jpg) |

**In the cockpit.** This poster is part of the Rosmontis skin by AIecrim; one button tapes up any picture of yours the same way.

![The view from the pilot's seat of an F/A-18C, with a poster taped to the canopy](docs/images/cockpit.jpg)

**Tanks too.** All 1,266 ground vehicles, standing where the game puts them. Your paint lies over the camouflage as it does in the game, and the chips, dust and bare metal stay where they are unless you paint them over.

![A Leopard 2A6 in a splinter pattern being painted in the hangar](docs/images/tank.jpg)

## Manage the skins you already have

Every skin you have installed, shown on its own vehicle. Filter by nation, search, sort by size, find the ones the game is not using, and delete what you no longer want.

| Your library | Make skins smaller |
|---|---|
| <img src="docs/images/library.jpg" width="440" alt="The library: installed skins as small pictures, one of them shown on an F/A-18 beside the list"> | <img src="docs/images/compact.jpg" width="440" alt="A list of skins that can be made smaller, each with its size before and after"> |

**Compact** finds textures that take more space than they need and lists what each skin would save before anything changes. In this library of 260 skins it found 72, for 1.1 GB in all. The skins keep their look, and the originals go to the Recycle Bin.

## Browse WT Live

Look through the skins people share on [WT Live](https://live.warthunder.com/) without leaving the app. Filter by nation, type, class or exact model, and turn a skin around in 3D before it goes into your game. The author's name and a link to the post stay with it.

![WT Live inside the app: posts for the F/A-18D, most liked first, with the filters above them](docs/images/live.jpg)

## Everything it does

- **Draw straight on the vehicle.** Brush, spray, eraser and colour picker work on the 3D model or on the flat texture. Paint crosses panel seams cleanly, a steady-hand setting smooths your lines, and Shift draws them straight.
- **Layers that stay editable.** Reorder, rename, lock, hide, blend, and undo as far back as you like. Each layer can let the original panel lines and wear show through.
- **Camouflage that ignores seams.** Blotches, splinter, digital, tiger, triangles and fades are worked out in 3D, so the pattern runs across wings and fuselage without a break.
- **Finish.** Make any layer matte, satin, gloss, metal or chrome. It is written to the game's surface texture, so it shows in the game. On tanks matte to gloss, because the game shows no metal under their paint.
- **Images, lettering and shapes.** Drop a picture on the aircraft, then drag, turn and resize it in place. Right-click it to flip it or to copy it to the other side, and rub out the parts you do not want: what is gone stays gone when the picture moves, until you bring it back.
- **Sit in the cockpit.** Look around from the pilot's own eye point, draw on panels and walls, and put pictures on them. Nearly every aircraft and helicopter has its cockpit.
- **Tape a picture up.** One button puts any picture on the canopy with strips of tape, on a piece of glass whose texture shows nowhere else you would see. White, silver, black or yellow tape, on two corners, four, or the top.
- **Tanks the way the game paints them.** A repaint covers the camouflage and leaves rubber, tracks and worn edges alone; one slider says how much of the wear to keep. Parts that come with a modification, such as a dozer blade or extra armour, take the paint as well. The camouflage between your paint can come along in the skin, or stay the one each player picks.
- **Every aircraft, helicopter and ground vehicle in the game**, about 2,800, with their names in your language. They are read from your own installation; none are bundled.
- **Put it in the game** with one button. The app writes compressed DDS textures and the `.blk` file into `UserSkins`.
- **Skins from WT Live, checked before you download.** See which vehicles a skin is made for first, and install only the variants you want.
- **On its own wheels.** The landing gear comes down as it does in the game, and a tail-dragger sits on its tail. Paint still goes onto the aircraft as it flies, with every door shut, so a pattern stays whole.
- **At home next to the game.** Laid out like the game's menus, with the research tree, the line-up and the aircraft standing in the game's own hangar: its map, light, weapon carts and crew, read from your installation, snow and Christmas tree included when it is the season.
- **Pictures.** One key saves what you see at 2560 by 1440, ready for a post.
- **Eight languages**: English, German, French, Spanish, Portuguese, Polish, Russian and Chinese. Each is one file in `app/src/lang`; add a file and it appears in the menu. No native speaker has checked the translations yet, so corrections are welcome.
- **Your skins as pictures.** Every vehicle comes up wearing the skin you have selected in the game, with all the others beside it as small pictures.

Projects are saved as you work and stay editable: strokes and images are stored as positions on the vehicle, not as pixels, so the same project exports at 1K, 2K, 4K or 8K.

## What it touches

The app only reads the game's files, and the game's settings in your documents to see which skin you have selected for each vehicle. In the game's folder it writes to one place, `UserSkins`, which the game provides for custom skins, and only when you press the button. Pictures you save go to `Pictures/War Thunder Skin Maker and Manager`. It never replaces a skin folder it did not make. Deleting moves folders to the Recycle Bin unless you choose otherwise, and stops if anything changed since you reviewed the list. Making skins smaller rewrites only textures, one at a time: each new file is compared with the old one first, and the old one goes to the Recycle Bin.

It goes online for one thing: the WT Live screens. They ask [live.warthunder.com](https://live.warthunder.com/) for lists, pictures and the skins you choose, at most one question a second, and only while you use them. No account, no tracking, and nothing about you or your files is sent. Downloads are unpacked in the app's own folder first; only textures, `.blk` files, pictures and text are kept, and nothing reaches the game until you press Install. If a folder with the same name is already there, it stays and the new one gets a number.

Skins are visible only to you unless you publish them on [WT Live](https://live.warthunder.com/), which has its own rules about what may be uploaded.

## Building

You need [Rust](https://rustup.rs) and [Node.js](https://nodejs.org) 22 or newer.

```sh
cd app
npm install
npm run desktop:build
```

| Folder | What is in it |
|---|---|
| `crates/dagor` | Read-only parsers for the game's packs: models, skeletons, textures, configuration |
| `crates/core` | Finding the game, the list of vehicles, the skin library, DDS export, projects |
| `crates/devserver` | The same functions over local HTTP, to work on the interface in a browser |
| `app` | The interface (React, three.js) and the desktop shell (Tauri) |

## Limits today

No ships yet: their skins can be sorted and deleted, not painted or shown in 3D. Tanks are shown with the camouflage at the size and angle the game starts with, and without modifications. Surface relief such as rivets and panel edges stays as it is in the game. Some parts of a vehicle share one piece of texture, and the app tells you when paint will show in two places.

## Licence

[![Licence: PolyForm Noncommercial 1.0.0](docs/images/licence.svg)](LICENSE.md)

Free for noncommercial use, under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You may use the app, change it and share it, as long as it is not for commercial purposes. For anything commercial, ask first. Parts made by others keep their own licences, listed in [THIRD_PARTY.md](THIRD_PARTY.md).

Skins in the pictures, all shared on WT Live: Crown and Enterprise by ErikaErilienkov, Schwarz by ZZXOO, USS Hornet by H4Nnah_K0Ch, Phrolova by Tibour_origin, [Rosmontis](https://live.warthunder.com/post/1143306/en/) by AIecrim. If one of the others is yours, say so and your name goes here. The tiger was painted for this page.

Independent project, not affiliated with or endorsed by Gaijin Entertainment. War Thunder is their trademark. No game files are included in this repository or in the app: the vehicles, their menu pictures, the flags and the hangar scenery are read from your own copy of the game while the app runs. Skins on WT Live belong to the people who made them.
