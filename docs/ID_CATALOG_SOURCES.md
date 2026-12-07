# ID Catalog Sources

The packaged ID Browser uses a static, searchable catalog. The separate Mod Browser scans active plugin records and resolves runtime IDs and names through Starfield; those session records are not included in the packaged counts below. The current source contains 23,308 displayed entries from 23,052 generated records plus 267 additional reviewed records, with five tested duplicate item pairs combined. Both Form IDs remain in the information panel for each combined item. Display IDs are normalized to eight uppercase hexadecimal characters. Optional content also stores its plugin and local Form ID; duplicate checks use that identity rather than assuming a fixed load-order prefix. Runtime IDs and availability are resolved through the lightweight native load-order endpoint.

## Catalog generation

The large catalog is generated from installed base-game, Shattered Space, Free Lanes (SFBGS00D.esm), and Terran Armada (SFBGS050.esm) master files. Base-game display names resolve only through the main English `STRINGS` table; dialogue and interface tables are kept separate because they reuse numeric keys. Shattered Space records use cleaned Editor IDs because this installation does not expose a separate verified localization table that can be safely paired with its records. Base-game and Shattered Space internal test, debug, template, placeholder, dummy, long-description faction, creature-attack, and engine-only records are filtered. Free Lanes and Terran Armada use the complete supported-type import described below. Visible labels are capped at 72 characters. The smaller hand-reviewed catalog remains authoritative when a generated record has the same Form ID.

The generated data covers player-facing weapons, armor and apparel, ammunition, aid, resources and miscellaneous items, books and notes, object mods, factions, NPCs, named locations and cells, and weather. The existing hand-reviewed entries continue to cover skills, traits, powers, environmental effects, ships, common utility IDs, companions, and frequently used records.

Ships use a reviewed 104-name table with 152 unique Base IDs. Generated GBFM records are retained in Ship Parts / Other Forms, and reviewed ships take precedence over matching generated records. Named FURN records are retained under Workshop / Outpost Objects, excluding animation/scene markers and templates; these records do not offer placement actions. REV-8 and Moonjumper are separate vehicle entries keyed to their small-master plugin/local IDs.

## Expansion labeling

An expansion-only entry must name its requirement in `detail`, where it is visible in the selected-result panel. Shattered Space and Terran Armada records show their paid-DLC requirements. Free Lanes records show their free-update source. Items are distributed into normal record categories; there are no source-only ID Browser sidebar categories. Unloaded masters remain searchable, but runtime-ID copying, gameplay actions, and picker use are disabled.

Quest Browser localization is generated separately using the matching master-file localization data. Its quest names and stage records are not part of the packaged ID Browser item catalog.

## Safety rules

- Do not restore the removed `console.command-center.searchForms` bridge route without a separately verified game-safe API.
- Reject duplicate Form IDs in the packaged catalog unless a documented record intentionally needs multiple user-facing aliases.
- Label DLC, Creation, or mod requirements on every affected entry.
- Prefer IDs corroborated by two independent lists or by direct inspection of the shipped game data.

## Free Lanes and Terran Armada records

Free Lanes supplies 1,666 named owned non-quest records and Terran Armada supplies 2,043. Both include WEAP, ARMO, AMMO, ALCH, MISC, BOOK, OMOD, FACT, NPC_, WTHR, CELL, LCTN, FURN, GBFM, PERK, and SPEL wherever present. Records are placed in matching type categories. Deleted records, unnamed records, placed references, scenery, and other engine record types are outside this ID catalog. Internal/test records are included with a reference-only note and no quick action. Matching master-file ownership avoids assigning DLC prefixes to base-game overrides; those IDs remain in their original master catalog. Localization falls back to cleaned Editor IDs.


## Settings reference

The separate lazy-loaded Settings category imports 6,759 unique names from Starfield_Game_Settings_Database_2-0-0.xlsx, using only the audited All Game Settings (GMST) sheet. This replaces the previous 8,705-row catalog: 153 settings are added, and all 2,099 names on the workbook's quarantined sheet are excluded. The workbook identifies those excluded entries as INI/editor settings, fragments, false string matches or other non-GMST records. The spreadsheet itself is not bundled. Source page: https://www.nexusmods.com/starfield/mods/18443 .

Metadata preserves reference effective values, Starfield.esm values, engine defaults, 90 add-on overrides and their source plugins, engine/editor scope, game-code reference counts, Address Library readers and workbook audit status. 2,402 settings have supplied record IDs: 2,312 base-game IDs and 90 plugin-qualified IDs. Record ownership and the source of an overriding value are distinct; the importer preserves both. These IDs are workbook references, not resolved runtime IDs. Neither workbook audit labels nor code-reference counts are in-game test outcomes.

The importer accepts the v2 workbook or its ZIP, validates headers, unique names, types and reference-ID formats, and rejects quarantined names in the active GMST sheet. Unsigned Int is normalized to Unsigned Integer. Zero and false defaults remain distinct from missing values. Numeric changes retain the review step and type/range checks. String settings are read-only; RGBA and editor-only settings are reference-only. Reset uses Starfield.esm, then engine defaults, then a supplied reference value without an add-on override. The six numeric add-on settings with no base-game or engine baseline do not offer base-game reset. Reset never silently applies a DLC override or restores mod/session values.

Game Settings group headings preserve original spreadsheet categories. MAIN alone uses labeled subgroups (MAIN / Scanner, Ships, Vehicles, Combat, Camera, Other). Cruise and throttle settings appear under Ships. The detail panel retains the original category for every setting.

As of 1.2.30, packaged QUST records are exclusively in Quest Browser. All 244 removed DLC quest records were matched by plugin/local ID against its existing entries. Quest Browser remains at 2,568 entries. Scanned mod quests remain available in Mod Browser.

## Visibility and findings

Advanced Options hides reference-only items, Locations, Ship Parts, and the Settings catalog by default, including searches and ID Favorites. Enable it from the Settings popup beside Help to reveal those entries. Normal and reference-only records are independently alphabetical, with reference-only last. Restrictions from reported tests are applied by owning plugin/local ID and also protect previously saved Favorites.

Cells are shown by default for teleporting. LCTN location records are Reference Only and require Advanced Options, including mod records and saved Favorites.
