# Luckplay glass artwork · V12.0

The [catalogue](glass.json) maps a reward or UI state to a scene, an accessible description and two local WebP files. The [renderer](../../scripts/prototype-glass-gl.js) and the double-clickable HTML share one generated [index](../../scripts/prototype-prize-index.js). Rendered scene definitions live in [scenes](../../scripts/prototype-glass-scenes.js), [reward models](../../scripts/prototype-glass-objects.js) and [service models](../../scripts/prototype-glass-service.js).

## Authoring

1. Use the existing WebGL2 materials and softened edge highlights. Keep the silhouette readable at a small size. Review both themes. `parcel` is the truck voucher, `ticket` the top-up voucher, `delivery` the parcel and `gift` the presentation box.
2. Add the scene and both `glass/<id>-{light,dark}.webp` fallbacks. The 23 scene pairs and the separate motion fallback supply 48 local files. `motion` only backs the presentation effect. `FREE_PULL` stays reserved. The known V1 weekly reward types are credits, top-up bonuses and shipping vouchers.
3. Register it in the manifest and regenerate the index. The command reads metadata and validates local file headers and lengths. Use the actual renderer to verify visual content.

```sh
python3 -B docs/prototypes/tools/verify_glass.py --write-index
python3 -B docs/prototypes/tools/verify_glass.py --check
```

## Acceptance

Review desktop and mobile, ordinary and featured rewards, disabled WebGL, reduced motion, narrow tiles and the shipping checkout. Decode each fallback in a browser. Test HTML over HTTP and as a local file. A missing mandatory scene or either theme blocks acceptance. The generic gift is for a generic reward, never a substitute for a missing voucher.

The V11.3 transparent illustration exporter, its input IDs and its 24 files are reproducible from Git `b93ba58`. Use the matching checkout for a historical replay. Its command for importing a cut-out is retired in this candidate.
