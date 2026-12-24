// The words a passphrase is made of: 2,048 of them, so each word drawn at random adds exactly 11 bits. Plain English words of three to
// seven letters, picked for being easy to read, say and type, without ones that sound alike or that a person may not want in a password.
// The list is no secret: the strength comes from the draw alone. Any change must keep every word once (test/core.test.ts).
export const WORDS: readonly string[] = `
able acorn acre across act actor adapt add admit adopt adult advice afar afford afloat age agile agree ahead aid aim air alarm album algae alike alive
alley allow almond almost aloe alone aloud alpine always amaze amber amount ample amuse anchor angle animal ankle annual answer antler anvil apex
apple apply april apron aqua arcade arch arctic arena argue arise armor army aroma arrive arrow art artist ash ashore ask aspen asset atlas atom
attend attic auburn august author auto autumn avenue avoid awake award aware awning axle azure baby back badge badger bagel bake baker ball ballet
balloon balm bamboo band banjo bank banner barber barge bark barley barn barrel base basic basil basin basket bat batch bath baton bay bazaar beach
beacon bead beak beam bean bear beard beast beat beauty beaver bed bee beech beetle behave behind beige bell belong belt bench bend beret berry best
better bike bill bind birch bird birth bison blade blanket blaze blend blimp blink block blond bloom blouse blue bluff blush board boat bobcat body
boil bold bolt bonnet bonus book boost boot border borrow boss bottle bottom bounce bowl box boxer brace braid brain brake branch brand brass brave
bread break breath breeze brew brick bride bridge brief bright bring brisk broad bronze brook broom brown browse brush bubble bucket buckle bud budget
buffet bugle build bulb bulk bull bumper bun bundle bunny bureau burger burrow bus bush busy butter button buy buzz cab cabin cable cactus cadet cafe
cage cake calf call calm camel camera camp canal canary candle candy canoe canopy canvas canyon cap cape captain car carbon card care cargo carol
carpet carrot carry cart carton carve case cash cashew castle casual cat catch cattle cause cave cedar celery cellar cello cement center cereal chain
chair chalk chance change chapel charge charm chart chase cheap check cheek cheer cheese chef cherry chess chest chew chick chief child chill chin
chip chisel choice choose chop chorus chrome chunk cider cinema circle circus citrus city claim clam clap class clay clean clear clerk clever click
cliff climb clinic clip cloak clock close cloth cloud clover clown club clue coach coal coast coat cobalt cobra cocoa code coffee coil coin cold
collar colt column comb come comet comic common condor cone consul cook cookie cool copper copy coral cord cork corn corner cosmic cosmos cost couch
cougar count couple court cousin cover cow cowboy coyote cozy crab cradle craft crane crater crayon cream create credit crew crisp crocus crop cross
crow crowd crown cruise crumb crunch crust cub cube cuckoo cup curb cure curl curry curve custom cute cycle cymbal dad daily dairy daisy dance dancer
dapper dare dart dash data date dawn day deal debate debut decade decide deck decor deep define degree delay delta demand denim depot depth deputy
derby desert design desk detail detour device dial diary dice diet dig digit dime dinghy dinner dip direct disc dish dive diver divide dizzy dock
doctor dodge dog doll dollar dolphin domain dome domino donate donkey donut door dot double dough dove dozen draft dragon drama draw drawer dream
dress drift drill drink drive drop drum dry duck duet dune dusk dust duty dwell dynamo eager eagle ear early earn earth easel east easy eat echo edge
edit effort egg eight either elbow elder elect eleven elf elk elm ember empire employ empty enable enamel end energy engine enjoy enough enter entire
entry epic equal era erase errand escape essay estate event evolve exact excite exhale exist exit exotic expand expert extend extra eye fabric face
fact factor fade fair fairy falcon false fame family famous fan fancy far farm farmer fast father faucet favor fawn feast fedora feed feel fellow felt
fence fennel fern ferry few fiber fiddle field fierce fifty fig figure file fill film filter final finch find fine finger finish fir firm first fish
fisher fit five fix fjord flag flame flap flash flask flat flavor flea fleece fleet flight flint flip float flock floor floral flow fluent fluff fluid
flute fly foam focus fog foil fold folk follow fond food foot forest forge forget fork form fort forty forum fossil foster found four fox frame free
freeze french fresh friday fridge friend fringe frog front frost frozen fruit fudge fuel full fun fund funny fur future fuzzy gadget galaxy gallon
gallop game gander garage garden garlic garnet gate gather gauge gazebo gear gecko gem genius gentle geyser giant gift giggle ginger girl give glad
glade glass glaze gleam glide glider globe glory gloss glove glow glue goal goat gold golden golf good goose gopher gorge grab grace grade grain grand
grant grape graph grass gravel gravy green greet grid grin grip groom groove ground group grove grow guard guess guest guide guitar gulf gull gum
guppy guru gust guy gym habit hair half hall halo hamlet hammer hand handle handy hang happen happy harbor hard harp harvest hat hatch haven hawk hay
hazel health heap heart heat heavy hedge height helium helmet help hem hen herald herb herd hero heron hidden high hike hiker hill hinge hint hippo
hive hobby hockey hold hollow holly home honest honey hood hoof hook hoop hop hope horn horse host hotel hound house hover hub hug human humble humor
hunt hurdle hurry husky hut hybrid ice icicle icing icon idea ideal idle igloo iguana image impact import inch income index indigo indoor infant
inform ink inlet inn inner input insect inside intend invent invest invite iris iron island issue italic item ivory ivy jacket jade jaguar jam jar
jaunt jazz jeans jelly jersey jester jet jigsaw job jog join joke jolly joy judge juggle juice july jumbo jump june jungle junior jury kale karate
kayak keen keep kelp kennel kept kernel kettle key kick kidney kilt kimono kind king kiosk kite kitten kiwi knee knit knob knock koala label labor
lace ladder ladle lagoon lake lamb lamp land lane lantern lap laptop large lark laser last latch late lather latte laugh launch laurel lava law lawn
layer lazy leader leaf league lean leap learn leash leave ledge left leg legacy legend lemon lemur lend length lens lesson let letter level lever lid
life lift light lilac lily lime limit line linen link lion liquid list listen liter little live lively lizard llama loaf lobby local locate lock
locket lodge loft logic long look loom loop loose lotion lotus loud lounge love lovely low loyal lucky lumber lunar lunch lupine luxury lynx lyric
magic magnet magpie major make mallet manage mango manner manor mantle manual maple marble march margin marina marine mark marker market marlin maroon
marsh mascot mask mason mast match math matter mauve mayor maze meadow meal mean medal medley mellow melody melon member memory mental menu merit
merry mesa metal meteor meter method metro middle might mild mile milk mill mimic mind mingle mini minnow minor mint minus minute mirror mist mitten
mix mixer mobile model modern modest moment monday money month moon mop mosaic moss moth mother motion motor mound mouse mouth move movie much mud
muffin mug mule mural museum music mute mutual myself myth nail name nap napkin narrow nation nature navy neat nebula neck nectar need needle neon
nephew nest net nettle new news newt nice nickel niece nimble nine noble nod noise nomad noodle noon normal north nose note notice novel nozzle number
nurse nut nutmeg nylon oak oar oasis oat obey object oboe obtain ocean octave odd offer office oil old olive omelet onion online onward opal open
opera option orange orbit orchid order organ orient origin oriole ornate osprey otter ounce outer outfit oval oven owl owner oxygen oyster pace pack
paddle page pail paint palace palm pan panda panel pansy pantry papaya paper parade parcel parent park parka parrot part party pass past pasta paste
pastel pastry patch path patio patrol pave paw pay peach peak peanut pearl pebble pecan pen pencil penguin penny people pepper perch period permit
person petal phone photo phrase piano pick pickle picnic pie pier pigeon pillar pillow pilot pinch pine pink pinto pipe pirate pitch pizza place plaid
plan planet plank plant plate play player plaza please pleat plenty plow pluck plum plume plus plush pocket poem poet point polar pole policy polish
polite polka pollen polo pond pony pool poplar poppy porch port possum poster pot potato pouch powder power praise prawn prefer press pretty price
pride print prism prize prompt proof proper proud prune public puddle puffin pull pulp pulse puma pump pupil puppet puppy pure purple purse push
puzzle python quail quaint quarry quart quartz queen quest quick quiet quill quilt quince quiver quiz quote rabbit race racket radar radio radish raft
rail rainbow raise raisin rake rally ramp ranch random range ranger rapid rare ratio rattle raven ravine reach react ready real reason recall recent
recipe record reed reef region relax relay relief rely remain remark remind remote remove render renew rent repair repeat reply report rescue resort
rest result retail return reveal review reward rhythm ribbon rice rich riddle ride ridge ring rinse ripe ripple rise river road roam roast robe robin
robot rock rocket rodeo roof rookie room root rope rotate rough round route rover row royal rubber ruby rudder rug rugby ruin rule ruler rumble run
runner rural rush rustic saddle safari safe saga sage sailor salad salmon salon salsa salt salute sample sand sandal satin saturn saucer sauna save
savor say scale scan scarf scenic school scone scoop scope score scout screen screw script scroll scrub seal search season seat second secret sedan
seed seek select sell senate send senior sense sequel sequin series serve settle seven shade shadow shake shape share shark sharp shawl shed sheep
sheet shelf shell shield shift shine ship shirt shoe shop shore short shovel show shower shrimp shrub shy side sierra sift sigh sight sign signal silk
silly silver simple sing singer single siren sister site six size skate sketch ski skill skip skirt sky slate sled sleep sleeve slice slide slim
slogan slope slow small smart smile smoke smooth snack snail snap snow soap soccer social sock soda sofa soft soil solar solid solo solve sonar song
sonic sonnet soothe sorbet sort sound soup south space spare spark speak speech speed spell spend sphere spice spike spiral splash spoke sponge spoon
sport spot spray spread spring sprout spruce square squash squid stable stack staff stage stamp stand staple star start state statue stay steady steam
steep stem step stereo stew stick stitch stock stone stop store stork story stove strand straw stream street stride string strong studio study stump
style submit suburb subway sudden sugar suit summer summit sundae sunday sunny sunset super supper supply sure surf swamp swan sway swift swim swing
switch swivel symbol syrup system table tablet tackle taco tactic tailor take talent talk tall tank tape target tart task taste tavern taxi tea teach
team teapot teddy tell tempo ten tender tennis tent tenth term test text thank thaw theme theory thing think third thirty thorn thread three thrive
throw thumb tiara ticket tidy tiger tile timber time tin tinsel tiny tiptoe tire title toast toffee token tomato tone tongue tool tooth top topaz
topic torch total toucan touch tour towel tower town toy track trade trail train travel tray treat tree trek trend tribe trick trim trio trip trophy
tropic trot trout truck true trunk trust truth try tuba tulip tuna tundra tune tunnel turkey turn turnip turtle tutor tuxedo twelve twenty twice twig
twin twirl type uncle under union unique unit unite unity unlock update upper urban urchin useful usher usual vacant vacuum valley value valve van
vapor vase vast vault vector velvet vendor verb verse vessel vest video view vine vinyl viola violet violin virtue visa visit visual vital vivid vocal
voice volcano volume vote voyage waffle wage wagon walk wall wallet walnut walrus waltz wander want warm wash watch water wax wealth weasel weave web
well west wheat wheel white wide width wild willow win wind window winner winter wire wisdom wise wish wizard wolf wombat wonder wool word work worker
world worth wreath wren wrench wrist writer yacht yak yard yarn year yeast yellow yodel young youth zebra zero zigzag zinc zipper zodiac zone zoom
`.trim().split(/\s+/);
