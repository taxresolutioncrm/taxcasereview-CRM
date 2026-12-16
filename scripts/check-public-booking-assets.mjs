import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PRODUCT_BOOKING_CONFIGS} from '../src/lib/productBookingConfig.js';
const hash=p=>{const b=readFileSync(p);return createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')};
assert.equal(hash('public/taxres-public-favicon.ico'),'90982dcfde6ee14387c1203a1a2fc82c67e17051');
assert.equal(hash('public/taxres-public-apple-touch.png'),'d534b99718bff647a19b65eec4e48b9c5611894b');
assert.equal(PRODUCT_BOOKING_CONFIGS.taxres_crm.favicon,'/taxres-public-favicon.ico');
assert.equal(PRODUCT_BOOKING_CONFIGS.taxres_crm.appleIcon,'/taxres-public-apple-touch.png');
assert.match(readFileSync('index.html','utf8'),/id="app-favicon" rel="icon" type="image\/x-icon" href="\/taxres-public-favicon.ico"/);
assert.match(readFileSync('src/pages/BookAppointment.jsx','utf8'),/productCfg\.appleIcon\|\|productCfg\.favicon/);
console.log('PASS marketing and booking favicon asset identity');

assert.equal(PRODUCT_BOOKING_CONFIGS.taxres_crm.logo,'/taxres-public-booking-logo.png');
assert.equal(hash('public/taxres-public-booking-logo.png'),'29326d05180345b794b75350c0bc548b514a080f');
