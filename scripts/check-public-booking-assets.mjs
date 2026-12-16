import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PRODUCT_BOOKING_CONFIGS} from '../src/lib/productBookingConfig.js';
const hash=p=>{const b=readFileSync(p);return createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')};
assert.equal(hash('public/taxres-public-favicon.ico'),'d90e7798f38db42dedf3323dedaab726d39fbaa3');
assert.equal(hash('public/taxres-public-apple-touch.png'),'6b18c65ce9e4a00fe22ac5976cc00834aec4f5ba');
assert.equal(PRODUCT_BOOKING_CONFIGS.taxres_crm.favicon,'/taxres-public-favicon.ico');
assert.equal(PRODUCT_BOOKING_CONFIGS.taxres_crm.appleIcon,'/taxres-public-apple-touch.png');
assert.match(readFileSync('index.html','utf8'),/id="app-favicon" rel="icon" type="image\/x-icon" href="\/taxres-public-favicon.ico"/);
assert.match(readFileSync('src/pages/BookAppointment.jsx','utf8'),/productCfg\.appleIcon\|\|productCfg\.favicon/);
console.log('PASS marketing and booking favicon asset identity');

assert.equal(PRODUCT_BOOKING_CONFIGS.taxres_crm.logo,'/taxres-public-booking-logo.png');
assert.equal(hash('public/taxres-public-booking-logo.png'),'29326d05180345b794b75350c0bc548b514a080f');
