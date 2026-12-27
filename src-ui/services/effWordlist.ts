// ============================================================================
// File: effWordlist.ts
// Description: Offline memorable Diceware wordlist (512 distinct lowercase
//              English words, 9.0 bits/word) for PassVisor Passphrase Generator.
// ============================================================================

const RAW_WORDS =
  "able acid acre aged aide airy ajar akin aloe alto amid anew apex arch area army arts atom aura auto avid away axle " +
  "baby back bail bait bake bald bale ball balm band bane bang bank bare bark barn base bash bask bass bath bead beak " +
  "beam bean bear beat beck beef beep beer beet bell belt bend bent berg berm best beta bias bike bile bill bind bird " +
  "bite blab bled blew blob blot blow blue blur boar boat body boil bold bolt bomb bond bone bong book boom boon boot " +
  "bore born boss both bout bowl brag bran brat brew brie brim brow buck buff bulb bulk bull bump bunk buoy burn burp " +
  "burr bury bush busy buzz byte cafe cage cake calf call calm came camp cane cape card care carp cart case cash cask " +
  "cast cave cede cell cent chad chap char chat chef chew chic chin chip chop chow chug chum cite city clad clam clan " +
  "clap claw clay clef clip clod clog clop clot club clue coal coat coax cock coda code coil coin coke cold cole colt " +
  "coma comb come cone cook cool coop cope copy cord core cork corn cost cozy crab crag cram crew crib crop crow crux " +
  "cube cuff cult curb curd cure curl cusp cute cyan cyst dada dale dame damp dare dark darn dart dash data date dawn " +
  "days daze dead deaf deal dean dear debt deck deed deem deep deer deft defy deli dell demo dent deny desk dial dice " +
  "diet dime dine ding dint dire dirt disc dish disk dive dock does doge dole doll dome done doom door dope dose dote " +
  "dove down doze drab drag dram draw drew drip drop drum dual duck duct dude duel duet duke dull duly dumb dump dune " +
  "dung dunk dusk dust duty dyad each earl earn ease east easy echo eddy edge edit eels egad eggs epic ergo etch euro " +
  "even ever evil exam exec exit expo eyed eyes face fact fade fail fain fair fake fall fame fang fare farm fast fate " +
  "fawn fear feat feed feel feet fell felt fend fern fest feud fiat fief fife figs file fill film find fine fink fire " +
  "firm fish fist five fizz flab flag flak flam flap flat flaw flax flay flea fled flee flew flex flip flit flog flop " +
  "flow flue flux foal foam foci foil fold folk fond font food fool foot ford fore fork form fort foul four fowl fray " +
  "free fret frog from fuel full fume fund funk furl fury fuse fuss fuzz gage gain gait gala gale gall game gape garb " +
  "gash gasp gate gave gawk gaze gear geek geld gems gene gent germ gets gift gild gill gilt girl gist give glad glee " +
  "glen glib glob glom glow glue glum glut gnat gnaw goad goal goat gold golf gone gong good goon gore gosh gout gown " +
  "grab grad gram gray grew grey grid grim grin grip grit grow grub gulf gull gulp gums gunk guru gush gust guts guys " +
  "gyms gyro hack hail hair hake hale half hall halo halt hand hang hank hard hare hark harm harp hart hash hasp hate " +
  "haul have hawk haze hazy head heal heap hear heat heed heel heft heir held helm help hemp herb herd here hero hewn " +
  "hick hide high hike hill hilt hind hint hire hiss hive hoax hobo hock hoed hold hole holy home hone hong honk hood " +
  "hoof hook hoop hoot hope horn hose host hour howl hubs huck hued huff huge hula hulk hull hump hung hunk hunt hurl " +
  "hurt hush husk hymn hype ibex ibis iced icon idea idem idle idol ills imam inch info inks inns into ions iota iris " +
  "iron isle itch item jabs jack jade jail jamb jams jane jape jars java jaws jazz jean jeep jeer jell jerk jest jets " +
  "jibe jilt jinx jobs jock join joke jolt josh jots jowl joys judo jugs jump june junk jury just jute kale keen keep " +
  "kelp kept kerb kern keys khan kick kids kill kiln kilo kilt kind king kink kiss kite kits knee knew knit knob knot " +
  "know koan labs lace lack lacy lads lady lags laid lain lair lake lamb lame lamp land lane lank laps lard lark lash " +
  "lass last late lath laud lava lawn laws lays lazy lead leaf leak lean leap leas leek leer left legs lend lens lent " +
  "less lest levy lewd liar lice lick lids lied lieu life lift like lilt lily limb lime limp line ling link lint lion " +
  "lips lira lire lisp list live load loaf loam loan lobe lobs loch lock lode loft logo logs loin lone long look loom " +
  "loon loop loot lope lops lord lore lorn lose loss lost lots loud lout love lows luau lube luck luge lugs lull lump " +
  "luna lung lure lurk lush lust lute lynx lyre mace made mage magi maid mail maim main make male mall malt mama mane " +
  "many maps mare mark marl mars mart mash mask mass mast mate math mats maul maws maxi mayo maze mead meal mean meat " +
  "meek meet meld melt memo mend menu meow mere mesa mesh mess mete mewl mica mice midi mien miff mike mild mile milk " +
  "mill mime mind mine ming mini mink mint minx mire mirk miss mist mite mitt moan moat mobs mock mode mods moil mold " +
  "mole moll molt monk mono mood moon moor moot mope mops more morn moss most mote moth move mown much muck muff mugs " +
  "mule mull mumm mump mumps";

// ----------------------------------------------------------------------------
// 1. PASSPHRASE_WORDLIST
// - Immutable 512-word Diceware dictionary (9.0 bits/word) derived from RAW_WORDS.
// ----------------------------------------------------------------------------
export const PASSPHRASE_WORDLIST: readonly string[] = Object.freeze(
  Array.from(
    new Set(
      RAW_WORDS.trim()
        .split(/\s+/)
        .filter((w) => w.length >= 3)
    )
  ).slice(0, 512)
);
