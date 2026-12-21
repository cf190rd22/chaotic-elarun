# Sheet releases

The character sheet's single file reads `character-sheet/release/version.json` and `sheet.html` from this
branch to keep itself up to date (see `character-sheet/tools/boot.js` on the development branch).

Anything put here runs for every player the next time their sheet opens online: only publish a build that
has passed its checks. Your data (main) is not on this branch.
