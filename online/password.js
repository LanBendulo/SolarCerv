/* Sets the family password of the online version. "Change family password.cmd" runs this; it needs the Vercel CLI signed in.
     node online/password.js            asks for one, or makes one up
     node online/password.js --random   makes one up without asking
   The password goes to Vercel and to a note in %LOCALAPPDATA%\SolarCerv, nowhere else. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..'), DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), 'SolarCerv'), NOTE = path.join(DIR, 'family-password.txt');
const WORDS = ('acorn alley amber anchor apple apron arrow aspen atlas autumn bacon badge bagel bakery balcony bamboo banana banjo barley basil basket beach beacon berry bicycle birch biscuit blanket blossom bonfire border bottle boulder bridge bronze bubble bucket butter button cabin cactus camera candle canoe canyon caramel cargo carpet carrot castle cedar cello cereal cherry chimney cinnamon citrus clover cobalt cocoa coconut coffee comet compass copper coral corner cotton cricket crystal cushion daisy dancer denim desert diamond dolphin domino donkey dragon drawer eagle echo eclipse elbow ember engine falcon feather fern ferry fiddle flamingo flute forest fossil fountain galaxy garden garlic gecko ginger glacier globe gravel guava guitar hammer harbor harvest hazel helmet heron hickory honey horizon island ivory jacket jasmine jelly jersey jungle juniper kayak kettle kitchen kiwi koala ladder lagoon lantern laurel lemon lentil library lilac lizard lobster lotus lychee magnet mango maple marble market meadow melon meteor mint mirror mitten monsoon mosaic muffin museum mustard nectar needle noodle nutmeg oasis ocean olive onion orange orchard orchid otter paddle palace panda papaya parrot pebble pencil pepper piano pickle pigeon pillow pine pirate planet plum pocket pony poplar potato prairie pumpkin puzzle quartz quilt rabbit raccoon radish rainbow raisin ribbon river robin rocket rooster saddle saffron sailor salmon sandal sapphire scarf sesame shadow shovel silver sketch spider spinach sponge squirrel stable summer sunset swallow tamarind teapot temple thunder tiger timber tomato topaz tractor trumpet tulip tunnel turtle umbrella valley vanilla velvet violet violin volcano waffle walnut walrus whistle willow window winter wizard yogurt zebra zipper').split(' ');
const pick = () => [...Array(4)].map(() => WORDS[crypto.randomInt(WORDS.length)]).join('-') + '-' + crypto.randomInt(10, 100);

const vercel = (args, input) => spawnSync('vercel ' + args, { cwd: ROOT, input, encoding: 'utf8', shell: true });
async function main() {
  let word = '';
  if (!process.argv.includes('--random')) {
    const rl = require('node:readline/promises').createInterface({ input: process.stdin, output: process.stdout });
    word = (await rl.question('New family password (at least 10 characters), or press Enter to have one made up: ')).trim(); rl.close();
    if (word && word.length < 10) { console.log('That is too short. Nothing was changed.'); process.exitCode = 1; return; }
  }
  word = word || pick();
  const put = vercel('env add FAMILY_PASSWORD production --force --sensitive --yes', word);
  if (put.status) { console.log('Vercel did not accept it, so nothing was changed. Is the Vercel CLI signed in?'); process.exitCode = 1; return; }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(NOTE, `SolarCerv family password:\r\n\r\n${word}\r\n`, { mode: 0o600 });
  console.log('Saved. It is also in ' + NOTE);
  if (process.argv.includes('--no-deploy')) return;
  console.log('Putting it online. This takes about a minute...');
  const up = vercel('deploy --prod --yes');
  console.log(up.status ? 'It is saved, but could not go online yet. Try again later.' : 'Done. Everybody has to sign in again with the new password.');
  if (up.status) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = { pick, WORDS };
