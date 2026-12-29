/**
 * Words for the example rows of an app. They are chosen only by what a table is called, so that a
 * page about dishes shows dishes. Nothing here is a real person, company or address on the web.
 */

/** Something that a row can be about: name | kind | sign | price | what it is | who made it | when. */
export interface Thing {
  name: string;
  group?: string;
  sign?: string;
  price?: number;
  about?: string;
  by?: string;
  year?: number;
}

const endsWith = (word: RegExp) => new RegExp(`(^|_)(${word.source})$`);

const things = (text: string): Thing[] => text.trim().split('\n').map((line) => {
  const [name, group, sign, price, about, by, year] = line.split('|').map((part) => part.trim());
  return {
    name, ...(group ? { group } : {}), ...(sign ? { sign } : {}), ...(price ? { price: Number(price) } : {}),
    ...(about ? { about } : {}), ...(by ? { by } : {}), ...(year ? { year: Number(year) } : {}),
  };
});

/** By the last words of the name of a table, in the singular: "power_up", or "restaurant". The first entry that fits counts. */
const SUBJECTS: { of: RegExp; things: Thing[] }[] = ([
  [/venue|hall|stage|studio|gallery|theat(er|re)|museum|branch|office|site/, `
Old Town Hall | Hall | 🏛️ | | High ceilings and a wooden floor
Harbour Stage | Open air | 🌊 | | Outside, right by the water
The Glasshouse | Garden | 🌿 | | Between palm trees, warm in every season
Riverside Park | Open air | 🌳 | | Meadow with a small stage
Cinema Lumen | Cinema | 🎬 | | One screen and ninety velvet seats
Mill Workshop | Workshop | 🛠️ | | Long tables and very good light`],
  [/restaurant|cafe|diner|eatery|bistro|food_?truck/, `
Trattoria Lucia | Italian | 🍝 | 2 | Fresh pasta, and pizza from a wood-fired oven
Green Bowl | Vegetarian | 🥗 | 1 | Big salads and warm bowls, made to order
Spice Route | Indian | 🍛 | 2 | Curries from north and south, as mild or hot as you like
Sakura Corner | Japanese | 🍣 | 3 | Sushi, ramen and a quiet garden
Taco Norte | Mexican | 🌮 | 1 | Handmade tortillas and slow-cooked fillings
Harbour Grill | Seafood | 🐟 | 3 | The catch of the day, straight from the boats`],
  [/recipe|cocktail/, `
Lemon pasta | Dinner | 🍋 | | Ready in 20 minutes, with things that are always in the kitchen
Overnight oats | Breakfast | 🥣 | | Mix in the evening, eat in the morning
Tomato soup | Lunch | 🍅 | | Roasted tomatoes, garlic and a little cream
Banana bread | Baking | 🍌 | | The browner the bananas, the better
Chickpea curry | Dinner | 🍛 | | One pot, and even better the next day
Apple crumble | Dessert | 🍎 | | Tart apples under a crisp top`],
  [/dish|menu|meal|food|dinner|lunch/, `
Margherita pizza | Italian | 🍕 | 9.5 | Tomato, mozzarella and basil
Falafel bowl | Vegetarian | 🧆 | 10.9 | Falafel, hummus, grains and pickled cabbage
Chicken tikka masala | Indian | 🍛 | 13.5 | Grilled chicken in a creamy tomato sauce, with rice
Miso ramen | Japanese | 🍜 | 12.9 | Noodles in a rich broth with a soft egg
Tacos al pastor | Mexican | 🌮 | 9.9 | Three tacos with pork, pineapple and coriander
Grilled sea bass | Seafood | 🐟 | 18.5 | With lemon, potatoes and herbs
Tagliatelle al ragù | Italian | 🍝 | 12.5 | Fresh egg pasta with a slow-cooked beef sauce
Garden salad | Vegetarian | 🥗 | 8.9 | Crisp leaves, cucumber, seeds and a lemon dressing
Vegetable samosas | Indian | 🥟 | 6.5 | Three crisp pastries with mint chutney
Salmon nigiri | Japanese | 🍣 | 11 | Eight pieces, with ginger and wasabi
Churros | Mexican | 🍩 | 5.5 | With warm chocolate sauce
Fish and chips | Seafood | 🍟 | 12 | Crisp batter, thick chips and tartare sauce`],
  [/grocery|ingredient|pantry|shopping|fridge/, `
Tomatoes | Vegetables | 🍅 | 3.2 | Ripe, on the vine
Oat milk | Fridge | 🥛 | 2.1 | The unsweetened one
Rice | Pantry | 🍚 | 2.5 | Two kilos
Coffee beans | Pantry | ☕ | 9.9 | Dark roast
Bananas | Fruit | 🍌 | 1.8 | Not too ripe
Olive oil | Pantry | 🫒 | 8.4 | Extra virgin`],
  [/product|merchandise|goods|sku|gift|collectible/, `
Canvas backpack | Bags | 🎒 | 59 | Holds a laptop, lunch and a rain jacket
Ceramic mug | Kitchen | ☕ | 14 | Glazed by hand, holds 300 ml
Desk lamp | Lighting | 💡 | 45 | Warm light that dims as far as you like
Wool scarf | Clothing | 🧣 | 32 | Soft merino, knitted in small batches
Steel bottle | Outdoor | 💧 | 24 | Keeps drinks cold for a day
Notebook set | Stationery | 📓 | 12 | Three notebooks with dotted pages
Rain jacket | Clothing | 🧥 | 89 | Light, and packs into its own pocket
Cast-iron pan | Kitchen | 🍳 | 39 | Gets better with every meal`],
  [/book|novel/, `
Pride and Prejudice | Novel | 📗 | 8.99 | Elizabeth Bennet and Mr Darcy change their minds | Jane Austen | 1813
Moby-Dick | Adventure | 🐋 | 10.5 | A captain, a crew and a white whale | Herman Melville | 1851
Frankenstein | Horror | ⚡ | 7.99 | A young scientist makes something that he cannot control | Mary Shelley | 1818
The Time Machine | Science fiction | ⏳ | 6.5 | A journey to the year 802,701 | H. G. Wells | 1895
Little Women | Novel | 🕯️ | 8.5 | Four sisters grow up | Louisa May Alcott | 1868
Around the World in Eighty Days | Adventure | 🎈 | 9.25 | A bet, a servant and a very full timetable | Jules Verne | 1872`],
  [/movie|film|series|episode|cinema/, `
The General | Comedy | 🚂 | | An engine driver goes after his stolen train | Buster Keaton | 1926
Metropolis | Science fiction | 🤖 | | A city above, and another one below | Fritz Lang | 1927
Nosferatu | Horror | 🧛 | | A count moves into the house next door | F. W. Murnau | 1922
The Kid | Drama | 🎩 | | A tramp finds a child, and keeps him | Charlie Chaplin | 1921
Safety Last! | Comedy | 🕰️ | | A shop assistant climbs a very tall building | Harold Lloyd | 1923
A Trip to the Moon | Adventure | 🌙 | | Six astronomers leave in a shell | Georges Méliès | 1902`],
  [/song|track|music|album|playlist|podcast/, `
Paper Boats | Indie | 🎵 | | A slow song for the last day of summer | The Lanterns
Night Train | Jazz | 🎷 | | Recorded in one take | Vale Trio
Slow Morning | Ambient | 🌅 | | For the first coffee of the day | Hollow Pines
City Windows | Pop | 🌃 | | The one that everybody hums | June Harbour
Long Way Home | Folk | 🎸 | | Two guitars and a voice | Mara Quill
Static | Electronic | 🎛️ | | Louder than it looks | Vektor Nine`],
  [/lesson|chapter|module|lecture|unit/, `
Welcome, and what you need | | 👋 | | A short look at the course and a list of things to have at hand.
The first simple exercise | | ✏️ | | Ten minutes, and nobody has to see the result.
Three common mistakes | | 🔍 | | And how to notice them early.
A longer example | | 🧩 | | From the first idea to the finished piece, step by step.
Practise on your own | | 🎧 | | A task to choose from, with a sample solution.
What to do next | | 🚀 | | Ideas for the weeks after the course.`],
  [/course|tutorial|curriculum|class|training/, `
Drawing for beginners | Art | ✏️ | 49 | Lines, light and shadow in eight short lessons
Spanish from zero | Languages | 💬 | 79 | Enough for a first conversation
Spreadsheet basics | Business | 📊 | 39 | Formulas, charts and clean tables
Web design | Technology | 💻 | 99 | Build a small site from start to finish
Public speaking | Communication | 🎤 | 59 | Calm nerves and clear words
Home cooking | Food | 🍲 | 45 | Ten dishes that always work`],
  [/problem|puzzle|kata|algorithm/, `
Reverse a string | Strings | 🔤 | | Return the letters of a text in the opposite order
Balanced brackets | Stacks | 🧱 | | Say whether every bracket is closed in the right order
Shortest path in a grid | Graphs | 🗺️ | | Find the fewest steps from one corner to the other
Merge sorted lists | Lists | 🔀 | | Turn two sorted lists into one
Word frequencies | Maps | 📊 | | Count how often each word of a text appears
Binary search | Search | 🔍 | | Find a number in a sorted list in as few steps as possible
Coin change | Dynamic programming | 🪙 | | Pay an amount with the fewest coins`],
  [/bug|ticket|issue|incident/, `
Sign-in is slow on phones | Performance | 🐢 | | It takes up to eight seconds on a normal connection
Wrong total on an invoice | Billing | 🧾 | | The discount is taken off twice
Search finds nothing with accents | Search | 🔍 | | "Café" works, "cafe" does not
Pictures turn sideways | Uploads | 🖼️ | | Only for photos that were taken upright
Email arrives twice | Email | 📨 | | Seen by three customers this week
Button hidden behind the keyboard | Mobile | 📱 | | On small screens, when a form is open`],
  [/step|instruction|direction/, `
Get everything ready | | 🧺 | | It saves time later
Start with the largest part | | 1️⃣ | | The rest follows from it
Take your time in the middle | | ⏳ | | This is where most of it happens
Check that everything is even | | 🔍 | | Correct it now, not at the end
Let it rest, then enjoy it | | ✨ | | Ten minutes are enough`],
  [/task|todo|to_?do|chore|action|reminder|checklist|subtask/, `
Book the meeting room | Office | 📌 | | For Thursday, one with a screen
Send the invoice | Finance | 🧾 | | With the new address
Review the new logo | Design | 🎨 | | Three versions, one favourite
Update the price list | Sales | 🏷️ | | Before the first of the month
Call the supplier | Purchasing | 📞 | | Ask about the delivery time
Prepare the demo | Product | 🖥️ | | Ten minutes, with real numbers
Order new chairs | Office | 🪑 | | Six of the grey ones`],
  [/project|campaign|initiative|sprint|milestone|workspace|board/, `
Website relaunch | Marketing | 🌐 | 12000 | New look, new words and faster pages
Office move | Operations | 📦 | 8000 | Out by the end of the quarter
Customer survey | Research | 📋 | 1500 | Twelve questions, two hundred answers
Mobile app | Product | 📱 | 24000 | The three things that people do every day
Spring newsletter | Marketing | 💌 | 600 | One story, one offer, one picture
Stock count | Operations | 🗃️ | 900 | Every shelf, once and for all`],
  [/event|concert|meetup|conference|festival|party|gig|workshop|webinar/, `
Founders' breakfast | Business | 🥐 | 9 | Coffee and five very short talks
Pottery workshop | Craft | 🏺 | 35 | Make two bowls and glaze one of them
Community run | Sport | 🏃 | 5 | Five kilometres along the river
Photography walk | Art | 📷 | 12 | Through the old town in the evening light
Garden open day | Nature | 🌷 | 4 | Seeds, cuttings and a lot of advice
Open-air concert | Music | 🎶 | 18 | Bring a blanket. It ends after sunset`],
  [/service|treatment|(appointment|session|visit)_?type|offering/, `
First consultation | Consultation | 🗓️ | 40 | A first talk about what you need
Follow-up | Consultation | 🔁 | 25 | A short look at how things went
Haircut | Hair | ✂️ | 35 | Wash, cut and style
Massage | Wellness | 💆 | 60 | One hour, from shoulders to feet
Check-up | Health | 🩺 | 50 | Once a year is enough
Coaching session | Coaching | 💬 | 70 | One goal and one plan`],
  [/plan|tier|membership|pricing/, `
Starter | Monthly | 🌱 | 0 | For trying things out
Team | Monthly | 🌿 | 29 | For up to ten people
Business | Monthly | 🌳 | 79 | For the whole company`],
  [/subscription/, `
Music streaming | Entertainment | 🎵 | 9.99 | For two people
Cloud storage | Technology | ☁️ | 2.99 | 200 GB
Newspaper | Reading | 📰 | 12 | Weekend edition
Gym | Health | 🏋️ | 29.9 | Can be cancelled every month
Phone | Home | 📱 | 15 | 20 GB of data`],
  [/link|bookmark|url|shortcut/, `
Spring sale | Shop | 🌷 | | Everything for the garden, until Sunday
Team handbook | Work | 📘 | | How we work, on one page
Summer menu | Food | 🍓 | | What is new on the menu
Photo album | Private | 📷 | | Pictures from the weekend
Job opening | Work | 💼 | | We are looking for a second baker
Event tickets | Events | 🎟️ | | Doors open at seven`],
  [/faq|help_?article/, `
How do I change my password? | Account | 🔑 | | Open your profile and choose "Change password".
Can I cancel at any time? | Payment | 💳 | | Yes. You can use everything until the end of the month.
How long does delivery take? | Orders | 📦 | | Two to four working days.
Who can see my data? | Privacy | 🔒 | | Only you, and the people you share it with.`],
  [/question|quiz|flash_?card|card|trivia/, `
Which planet is closest to the sun? | Science | 🪐 | | Mercury
What is the capital of Portugal? | Geography | 🗺️ | | Lisbon
How many strings does a violin have? | Music | 🎻 | | Four
Which metal is liquid at room temperature? | Science | 🌡️ | | Mercury
In which city are the Uffizi? | Art | 🖼️ | | Florence
What is seven times eight? | Maths | ➗ | | 56`],
  [/note|journal|memo|diary|idea|thought/, `
Ideas for the garden | Home | 🌿 | | Lavender by the wall, herbs near the kitchen door.
Meeting with Nora | Work | 📝 | | New opening hours from May. She sends the draft on Friday.
Books to read | Reading | 📚 | | Two novels, and the one about rivers.
Packing list | Travel | 🧳 | | Charger, rain jacket, the small camera.
Bread, second try | Cooking | 🍞 | | More water, a longer rest and a hotter oven.
Running plan | Health | 👟 | | Three times a week, and one long run on Sunday.`],
  [/post|article|blog|story|news|thread|discussion|topic/, `
A week without a car | Travel | 🚲 | | What I missed, and what I did not miss at all.
How we plan our week | Work | 🗓️ | | Half an hour on Monday saves the rest of it.
Three lamps for small rooms | Home | 💡 | | Good light does not need much space.
The best soup for cold days | Food | 🥣 | | Leeks, potatoes and patience.
Learning to swim at forty | Sport | 🏊 | | It is never too late, but the water is always cold.
Notes from a small bookshop | Culture | 📚 | | What people ask for when they do not know the title.`],
  [/plant|flower|crop|seed|tree/, `
Monstera | Monstera deliciosa | 🌿 | 25 | Bright room, no direct sun
Basil | Ocimum basilicum | 🌱 | 3 | Likes the kitchen window
Peace lily | Spathiphyllum | 🪴 | 14 | Hangs its leaves when it is thirsty
Cactus | Mammillaria | 🌵 | 8 | Hardly any water in winter
Lemon tree | Citrus limon | 🍋 | 49 | Outside from May to October
Lavender | Lavandula | 🪻 | 6 | Full sun and dry feet`],
  [/trail|hike|walk|route/, `
River loop | Easy | 🏞️ | | Flat, shady and never far from the water
Eagle Ridge | Hard | ⛰️ | | Steep at the start, with a view all the way back
Old mill path | Easy | 🌾 | | Through fields to the mill and its café
Three lakes | Medium | 💧 | | Take something to swim in
Forest stairs | Medium | 🌲 | | 412 steps, and a bench at the top
Coast walk | Medium | 🌊 | | Best in the evening`],
  [/hotel|room|property|listing|apartment|house|accommodation|rental|flat/, `
Garden room | Double | 🛏️ | 95 | Quiet, with a door to the garden
Attic flat | Apartment | 🏠 | 140 | Two rooms under the roof, and a small balcony
Harbour view | Double | ⛵ | 120 | Wake up with the boats
Single by the stairs | Single | 🪟 | 60 | Small, bright and close to breakfast
Family suite | Suite | 🧸 | 180 | Room for four and all their things
Studio in the yard | Studio | 🚲 | 88 | With a kitchen and two bikes`],
  [/trip|destination|travel|city|place|attraction|itinerary|location/, `
Lisbon | City | 🏙️ | 320 | Trams, tiles and custard tarts
Lofoten | Nature | 🏔️ | 640 | Red cabins between mountains and sea
Kyoto | Culture | 🍁 | 980 | Gardens, temples and very good noodles
Cape Town | City | 🌍 | 870 | A mountain in the middle and two oceans around it
Ljubljana | City | 🐉 | 210 | Small, green and full of bridges
Madeira | Nature | 🌺 | 430 | Walks along old water channels`],
  [/workout|exercise|routine|activity|fitness/, `
Morning run | Cardio | 🏃 | | Easy pace, along the river
Push-ups | Strength | 💪 | | Three rounds with a short break
Yoga flow | Mobility | 🧘 | | Slow, and good after a long day
Cycling | Cardio | 🚴 | | The hilly route
Squats | Strength | 🏋️ | | Keep your back straight
Plank | Core | ⏱️ | | A little longer than last time`],
  [/habit|goal|resolution|objective/, `
Drink two litres of water | Health | 💧 | | One glass at a time
Read for 20 minutes | Learning | 📖 | | Before going to sleep
Walk 8,000 steps | Health | 👟 | | Get off one stop earlier
No phone after ten | Sleep | 🌙 | | It charges in the kitchen
Practise the guitar | Music | 🎸 | | Four chords are enough for now
Cook at home | Food | 🍳 | | Three times a week`],
  [/expense|transaction|spending|bill|purchase|cost|saving/, `
Weekly groceries | Groceries | 🛒 | 64.2 | Market and supermarket
Electricity | Home | 💡 | 48 | Monthly payment
Train ticket | Transport | 🚆 | 27.5 | There and back
Dinner with friends | Eating out | 🍽️ | 38.9 | The new place on the corner
Running shoes | Clothing | 👟 | 95 | The old ones were done
Cinema | Free time | 🎬 | 14 | Two tickets`],
  [/income|salary/, `
Salary | Work | 💼 | 2850 | Monthly
Sold the old bike | Private | 🚲 | 140 | In cash
Weekend workshop | Side job | 🛠️ | 320 | Two days
Tax refund | Taxes | 🏛️ | 212 | For last year`],
  [/budget/, `
Groceries | Home | 🛒 | 400 | For the whole month
Eating out | Free time | 🍽️ | 120 | Twice a month
Transport | Everyday | 🚆 | 90 | Trains and bikes
Holiday | Savings | 🏖️ | 250 | For the summer`],
  [/lead|deal|opportunity|proposal|quote|offer|contract/, `
New menus for spring | Printing | 🖨️ | 1800 | 500 copies, folded once
Coffee for the office | Food | ☕ | 950 | Two kilos a week
Brand refresh | Design | 🎨 | 4200 | Logo, colours and a short guide
Tables for the terrace | Furniture | 🪑 | 7600 | Twelve of them, for any weather
Evening classes | Education | 📘 | 1200 | Two groups until summer
Bikes for the team | Retail | 🚲 | 3100 | Eight city bikes and a pump`],
  [/company|supplier|vendor|organi[sz]ation|brand|partner|sponsor|store|shop/, `
Linden Print Shop | Printing | 🖨️ | 1800 | Flyers, menus and business cards
Harbour Coffee | Food | ☕ | 950 | Roasts for eleven cafés in town
Studio Brightside | Design | 🎨 | 4200 | Three people and a very old dog
Marlow Furniture | Furniture | 🪑 | 7600 | Tables that last
Bright Path Tutors | Education | 📘 | 1200 | Lessons after school
Solway Bikes | Retail | 🚲 | 3100 | Sells and repairs`],
  [/channel|chat|conversation|forum/, `
General | Everyone | 💬 | | Everything that fits nowhere else
Introductions | Everyone | 👋 | | Say hello and tell us where you are
Help | Questions | 🛟 | | Ask here, there is always somebody who knows
Show and tell | Projects | 🎨 | | What are you working on?
Weekend plans | Free time | ⛺ | | Walks, films and good food
Announcements | News | 📣 | | Only the important things`],
  [/team|department|group|club|community/, `
Design | Creative | 🎨 | | How things look and feel
Operations | Office | 📦 | | Keeps everything running
Customer care | Service | 💬 | | Answers within a day
Sales | Business | 📈 | | Knows every customer by name
Research | Product | 🔬 | | Asks before we build`],
  [/power_?up|booster|perk|spell|weapon|ability/, `
Speed boost | Movement | ⚡ | | Twice as fast for a short while
Shield | Protection | 🛡️ | | One crash does no harm
Double points | Score | ✨ | | Everything counts twice
Slow motion | Time | 🐌 | | More time to think
Extra life | Protection | ❤️ | | Carry on where you were
Magnet | Score | 🧲 | | Draws food towards you`],
  [/achievement|badge|reward|trophy|medal/, `
First steps | Beginner | 👣 | 10 | Finish your first round
On a roll | Streak | 🔥 | 50 | Seven days in a row
Early bird | Special | 🌅 | 20 | Start before seven in the morning
Collector | Progress | 🧺 | 40 | Find everything there is to find
Helping hand | Community | 🤝 | 30 | Answer someone's question`],
  [/job|vacancy|opening|career/, `
Frontend developer | Technology | 💻 | 62000 | Builds what people see, together with two designers
Shop assistant | Retail | 🛍️ | 31000 | Four days a week, Sundays free
Nurse | Health | 🩺 | 44000 | A small ward with a good team
Primary school teacher | Education | 🍎 | 46000 | From September, class 2b
Bike mechanic | Crafts | 🔧 | 35000 | Own workshop, own keys
Data analyst | Technology | 📊 | 58000 | Asks good questions about numbers`],
  [/pet|animal|dog|cat|horse/, `
Bella | Dog | 🐕 | | Loves every person and no other dog
Milo | Cat | 🐈 | | Sleeps on the keyboard
Kiwi | Parrot | 🦜 | | Says good morning at night
Oscar | Rabbit | 🐇 | | Afraid of carrots
Luna | Dog | 🐩 | | Swims better than she walks
Pepper | Hamster | 🐹 | | Awake from ten`],
  [/vehicle|car|bike|truck|motorcycle|scooter|fleet/, `
City bike | Bike | 🚲 | 12 | Seven gears and a basket
Compact car | Car | 🚗 | 39 | Five seats, easy to park
Delivery van | Van | 🚐 | 65 | Room for a sofa
Electric scooter | Scooter | 🛴 | 9 | Up to 40 km
Estate car | Car | 🚙 | 52 | For holidays with luggage`],
  [/gear|equipment|tool|device|asset|hardware|instrument|machine|inventory|stock|supply|supplies|material|part/, `
Projector | Electronics | 📽️ | 420 | With cable and remote control
Cordless drill | Tools | 🛠️ | 129 | Two batteries
Camera | Electronics | 📷 | 680 | With a 35 mm lens
Tent | Outdoor | ⛺ | 180 | For three people
Label printer | Office | 🏷️ | 75 | Needs 12 mm tape
Folding table | Furniture | 🪑 | 58 | Seats six`],
  [/medication|medicine|supplement|prescription|vitamin|drug/, `
Vitamin D | Supplement | ☀️ | 7.5 | With breakfast
Magnesium | Supplement | 💊 | 9 | In the evening
Nose spray | Allergy | 🤧 | 6.2 | Only in spring
Eye drops | Allergy | 👁️ | 8.9 | Both eyes
Iron tablets | Supplement | 🩸 | 11 | Not together with coffee`],
  [/document|file|template|report|form|attachment|upload|resource/, `
Team handbook | PDF | 📘 | | How we work, on twelve pages
Price list | Spreadsheet | 📊 | | Valid from the first of the month
Floor plan | Image | 🗺️ | | Ground floor and garden
Meeting notes | Text | 📝 | | What we decided, and who does it
Logo files | Archive | 🎨 | | For print and for screens
Rental agreement | PDF | 📄 | | Signed by both sides`],
  [/tag|label|keyword|interest|hobby/, `
Ideas | | 💡
Important | | ❗
Later | | 🕰️
Home | | 🏠
Work | | 💼`],
  [/skill/, `
Drawing | Creative | ✏️ | | By hand and on screens
Bookkeeping | Office | 🧾 | | Every month, on time
Spanish | Languages | 💬 | | Enough for work
Photography | Creative | 📷 | | People and places
Cooking | Everyday | 🍳 | | For many`],
  [/game/, `
Paper Planes | Puzzle | ✈️ | 4.99 | Fold, throw and hope for wind
Night Harbour | Adventure | ⛵ | 14.99 | Find out who switched off the lighthouse
Snail Race | Racing | 🐌 | 2.99 | Slower than any other racing game
Castle of Cards | Strategy | 🏰 | 9.99 | Build high, but not too high
Beat Street | Music | 🥁 | 7.5 | Tap along until your neighbours do, too`],
  [/notification|alert|announcement/, `
Your order is on its way | Orders | 📦 | | It arrives tomorrow before noon.
New comment on your post | Community | 💬 | | "This helped me a lot, thank you!"
Your password was changed | Account | 🔑 | | If that was not you, let us know.
A week in numbers | Summary | 📊 | | You were here on five days.`],
] as [RegExp, string][]).map(([of, text]) => ({ of: endsWith(of), things: things(text) }));

/** What the rows of a table can be about, by its name in the singular, such as "power_up". */
export const thingsFor = (name: string): Thing[] | undefined => SUBJECTS.find(({ of }) => of.test(name))?.things;

export interface Person {
  first: string;
  last: string;
  handle: string;
  sign: string;
}

/** The person who looks at the preview, and others. None of them exist. */
export const PEOPLE: Person[] = [
  ['Alex', 'Example', 'alex', '🦊'], ['Maya', 'Lindholm', 'mayali', '🐼'], ['Jonas', 'Okafor', 'jokafor', '🦉'], ['Priya', 'Brandt', 'priyab', '🐝'],
  ['Tomás', 'Weller', 'tomweller', '🐢'], ['Elena', 'Marsh', 'marshmallow', '🦋'], ['Omar', 'Castell', 'castello', '🐙'], ['Grace', 'Yamada', 'graceful', '🦩'],
  ['Lucas', 'Fenn', 'fennec', '🐧'],
].map(([first, last, handle, sign]) => ({ first, last, handle, sign }));

export const IS_PEOPLE = endsWith(/user|staff|client|contact|customer|patient|student|employee|member|friend|author|teacher|doctor|artist|guest|driver|candidate|applicant|attendee|participant|instructor|trainer|coach|agent|speaker|volunteer|tenant|owner|player|profile|people|person|follower|creator|seller|host|provider|therapist|barber|stylist|tutor|musician|coworker|colleague|resident|parent|child|kid/);

/** What people write about something that they bought, ate or tried, with their stars. */
export const REVIEWS: [stars: number, text: string][] = [
  [5, 'Exactly what I was hoping for. I will be back.'],
  [4, 'Very good, only a little slower than expected.'],
  [5, 'Friendly, quick and just right. Thank you!'],
  [3, 'Fine, but nothing special.'],
  [4, 'Good value. I told two friends about it.'],
  [2, 'Not for me. It looked better in the pictures.'],
  [5, 'My second time, and just as good as the first.'],
  [4, 'Some details could be better, the rest is excellent.'],
  [5, 'Worth every cent.'],
  [3, 'Good, though I had expected a bit more.'],
  [4, 'A nice surprise. Everything was as described.'],
];

export const CAPTIONS = ['The view from the top', 'Early in the morning', 'Just before the rain', 'Everybody made it', 'The last one of the day'];

export const SIGNS = ['🌿', '⛰️', '🌊', '🌅', '🌸', '🍂', '🏕️', '🌾'];

export const MESSAGES = [
  'This helped me a lot, thank you!', 'Can we move it to Thursday?', 'I would change the second part, the rest is great.', 'Looks good to me.',
  'Does anybody know when the next one is?', 'Done. I left a note on your desk.', 'Good point. Let us talk about it tomorrow.',
];

export const PLACES: { street: string; city: string; country: string; zip: string; at: [number, number] }[] = [
  { street: '12 Harbour Street', city: 'Lisbon', country: 'Portugal', zip: '1100-012', at: [38.71, -9.14] },
  { street: '48 Mill Lane', city: 'Oslo', country: 'Norway', zip: '0150', at: [59.91, 10.75] },
  { street: '7 Garden Square', city: 'Bengaluru', country: 'India', zip: '560001', at: [12.97, 77.59] },
  { street: '103 Station Road', city: 'Toronto', country: 'Canada', zip: 'M5H 2N2', at: [43.65, -79.38] },
  { street: '5 Lighthouse Way', city: 'Cape Town', country: 'South Africa', zip: '8001', at: [-33.92, 18.42] },
  { street: '29 Old Market', city: 'Kyoto', country: 'Japan', zip: '600-8001', at: [35.01, 135.77] },
];

/** Values for columns that only say how something is, by the name of the column. */
export const SETTINGS: [column: RegExp, values: string[]][] = [
  [/^level$|skill_?level|experience/, ['Beginner', 'Intermediate', 'Advanced']],
  [/difficulty/, ['easy', 'medium', 'hard']],
  [/priority|urgency|importance|severity/, ['medium', 'high', 'low']],
  [/payment_?method|pay(ment)?_?type|method$/, ['card', 'cash', 'bank_transfer']],
  [/currency/, ['EUR']],
  [/programming|code_?language|editor_?language/, ['python', 'typescript', 'java']],
  [/language|locale/, ['English', 'Spanish', 'German', 'Hindi']],
  [/time_?zone/, ['Europe/Lisbon', 'Asia/Kolkata', 'America/Toronto']],
  [/colou?r/, ['Forest green', 'Sand', 'Navy', 'Terracotta', 'Slate']],
  [/size/, ['M', 'L', 'S', 'XL']],
  [/season/, ['spring', 'summer', 'autumn', 'winter']],
  [/gender|sex$/, ['female', 'male', 'other']],
  [/mood|feeling/, ['calm', 'happy', 'tired', 'proud']],
  [/weather/, ['sunny', 'cloudy', 'rainy']],
  [/meal_?type/, ['breakfast', 'lunch', 'dinner', 'snack']],
  [/frequency|interval|recurrence|repeat|cycle/, ['daily', 'weekly', 'monthly']],
  [/theme/, ['light', 'dark']],
  [/job_?title|occupation|profession|specialty|speciali[sz]ation|department/, ['Design', 'Customer care', 'Training', 'Operations']],
  [/role|position/, ['member', 'editor', 'member', 'manager']],
  [/unit/, ['pieces', 'litres', 'kg', 'packs', 'pieces', 'bottles']],
  [/plan|tier/, ['free', 'team']],
  [/visibility|privacy/, ['public', 'private']],
  [/^room$|_room$/, ['Kitchen', 'Living room', 'Bedroom', 'Balcony']],
  [/pattern|layout|shape/, ['Open field', 'Two walls', 'Islands', 'Zigzag', 'Spiral', 'Maze']],
  [/version/, ['1.2.0', '1.1.3', '1.1.0', '1.0.0']],
  [/device|platform|browser/, ['Phone', 'Laptop', 'Tablet']],
  [/source|channel|referrer|medium/, ['Newsletter', 'Search', 'Friends', 'Social media']],
];

/** What a status usually says, by what has one. */
export const STATES: [table: RegExp, values: string[]][] = [
  [/submission|attempt/, ['Accepted', 'Wrong answer', 'Accepted', 'Time limit exceeded']],
  [/order|shipment|deliver|package/, ['preparing', 'on_the_way', 'delivered', 'delivered']],
  [/payment|invoice|bill|transaction|subscription/, ['paid', 'pending', 'paid', 'paid']],
  [/appointment|booking|reservation|session|event|meeting|class/, ['confirmed', 'pending', 'confirmed', 'cancelled']],
  [/task|todo|issue|ticket|bug|step|goal|project|sprint|milestone|campaign/, ['in_progress', 'todo', 'done', 'todo']],
  [/post|article|page|recipe|course|lesson|document|blog/, ['published', 'draft', 'published']],
  [/application|candidate|lead|deal|opportunit|request|proposal/, ['new', 'in_review', 'accepted', 'declined']],
  [/book|movie|film|series/, ['reading', 'planned', 'finished']],
  [/.*/, ['active', 'active', 'paused', 'active']],
];
