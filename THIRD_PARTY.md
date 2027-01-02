# Third-party notices

## Dagor Engine

The file layouts read by `crates/dagor` were implemented from the loader source of the Dagor Engine,
https://github.com/GaijinEntertainment/DagorEngine, published under this licence:

```
BSD 3-Clause License

Copyright (c) 2023, Gaijin Entertainment
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
```

Its shaders are published under the same licence. What the War Thunder look does with light was learned from them and written anew in `app/src/engine`:

- `dynamic_masked_chrome_inc.dshl`, `gbuffer.dshl`, `psh_tangent.hlsl`: what the channels of an aircraft's textures mean, how smoothness and metal are read, and that highlights fade on paint darker than charcoal (`surface.ts`)
- `rt_surface_params.dshl`: how a tank's own texture, its camouflage and a skin lie on top of each other, and how often the camouflage repeats (`surface.ts`, `shaders.ts`)
- `diffuse_brdf.hlsl`, `deferred_shadow_common.dshl`: the diffuse model and how sun, sky and occlusion are put together (`surface.ts`, `post.ts`)
- `tonemapHelpers/lottesSCurve.hlsl`: the tone curve, after Timothy Lottes, "Advanced Techniques and Optimization of HDR Color Pipelines", GDC 2016 (`tone.ts`)
- the loaders and shaders of placed objects, land mesh, height map, land classes, decals and grass (`rendInst`, `landMesh`, `heightmap`, `randomGrass`), and those of layered paint, trees and their far pictures: how the hangar's map is stored and mixed (`crates/dagor/src/level.rs`, `land.rs`, `things.ts`, `ground/`)
- `dofProperties.h`: how the numbers of a depth of field setting become the size of a blurred point (`lens.ts`)

## Typefaces

Inter, IBM Plex Mono, Fira Sans Condensed and PT Sans, each under the SIL Open Font License 1.1, from the `@fontsource` packages, which carry the full licence texts.

## Skies

The three skies are photographs from [Poly Haven](https://polyhaven.com), released under CC0. Credit is not required and gladly given: "Kloofendal Overcast (Pure Sky)" by Greg Zaal, "Kloofendal 48d Partly Cloudy (Pure Sky)" by Greg Zaal and Jarod Guest, "Belfast Sunset (Pure Sky)" by Dimitrios Savva, Greg Zaal and Jarod Guest. They were cropped and re-encoded.

## Animation Compression Library

The reader for landing gear movement (`crates/dagor/src/anim.rs`) follows the format of ACL, copyright (c) Nicholas Frechette, MIT licence.

## meshoptimizer

The index sequence decoder follows the format of meshoptimizer, copyright (c) Arseny Kapoulkine, MIT licence.
