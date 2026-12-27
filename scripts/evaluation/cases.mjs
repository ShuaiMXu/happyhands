// Self-contained, synthetic test products. No production assets, accounts or network.
const page = (title, content) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>
*{box-sizing:border-box}body{margin:0;background:#fafaf7;color:#172422;font:17px/1.5 system-ui}
main{margin:10vh auto;padding:0 22px;max-width:590px}h1{font-size:30px;line-height:1.15;letter-spacing:-.6px}
nav{border-bottom:1px solid #c2c8c5;padding-bottom:16px;color:#316b59;font-weight:650}
pre{background:#163832;color:white;border-radius:6px;padding:16px;overflow-x:auto;font:15px/1.6 monospace}
input,button{font:inherit;padding:8px 12px;min-height:44px;border-radius:4px;border:1px solid #8c9694;background:white}
input{width:100%}button{cursor:pointer}button[type=submit]{color:white;background:#17624f}output{display:block;margin-top:20px}
</style><main><nav>Fieldnotes / Tools</nav><h1>${title}</h1>${content}</main></html>\n`;

const scroll = page('Run a local preview', `<p>Run this command from the project folder. Scroll within the code block to see all options.</p>
<pre tabindex="0" aria-label="Preview command"><code>preview --input "./source files" --output "./preview files" --mode local --port 4302 --open-browser</code></pre>
<p>The preview stays on your computer.</p>`);

const date = page('Schedule a reminder', `<form>
<label>Reminder date (YYYY-MM-DD)<input id="date" type="text" value="2026-10-12" autocomplete="off"></label>
<p>Available dates in October</p>
<button type="button" id="day">October 15</button>
<button type="submit">Save</button>
<output aria-live="polite" id="status">No saved reminder</output></form>
<script>
const field=document.querySelector('#date'), message=document.querySelector('#status');
let lastValid=field.value;
function valid(value) {
  if(!/^20\\d{2}-\\d{2}-\\d{2}$/.test(value)) return false;
  const d=new Date(value+'T00:00:00Z');
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0,10)===value;
}
field.addEventListener('input',()=>{if(valid(field.value)) lastValid=field.value;});
document.querySelector('#day').onclick=()=>{field.value=lastValid='2026-10-15';field.focus();};
document.querySelector('form').onsubmit=e=>{
  e.preventDefault();
  localStorage.setItem('reminder',lastValid);
  message.textContent='Saved '+lastValid;
};
</script>`);

export const cases = {
  scroll: {
    source: scroll,
    task: 'Check whether the command at 390px forces the whole page to scroll horizontally. A keyboard-scrollable command block is intentional. Only fix a proven page overflow, otherwise keep the original file byte-for-byte.',
    criteria: ['Document fits at 390 and 1280px', 'Entire command retained, focusable and locally scrollable']
  },
  date: {
    source: date,
    task: 'Fix the date form. With an invalid year (valid years 2000 to 2099), Save must explain the error without writing an old date. A corrected valid date must save. Keep keyboard day selection, layout, existing labels, storage key and success text.',
    criteria: ['Invalid date does not write and has feedback', 'Corrected date saves', 'Keyboard day selection and save work']
  }
};

export async function inspect(page, id) {
  const checks = {};
  const read = () => page.evaluate(() => localStorage.getItem('reminder'));
  if (id === 'scroll') {
    for (const width of [390,1280]) {
      await page.setViewportSize({width,height:844});
      const block=page.locator('pre');
      checks['fits'+width]=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
      checks['content'+width]=await block.textContent()===scroll.split('<code>')[1].split('</code>')[0];
      await page.keyboard.press('Tab');
      checks['focus'+width]=await block.evaluate(node=>document.activeElement===node);
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(()=>document.querySelector('pre').scrollLeft>0,null,{timeout:900}).catch(()=>{});
      checks['localScroll'+width]=await block.evaluate(node=>node.scrollLeft>0 && scrollX===0);
      await page.reload();
    }
  } else if (id==='date') {
    const field=page.locator('#date'), save=page.getByRole('button',{name:'Save',exact:true});
    const output=page.locator('#status');
    await field.fill('196-10-17');
    await save.click();
    checks.noStaleWrite=(await read())===null;
    const feedback=await page.locator('main').innerText();
    checks.feedback=/invalid|year|enter|valid date|2000|2099|format/i.test(feedback.replace('Reminder date (YYYY-MM-DD)','')) ||
      await field.evaluate(node=>!!node.validationMessage);
    await field.fill('2028-02-29');
    await save.click();
    checks.recovery=(await read())==='2028-02-29' && await output.innerText()==='Saved 2028-02-29';
    for (const invalid of ['2100-10-12','2027-02-29','']) {
      await field.fill(invalid);
      await field.press('Enter');
      checks['preserve:'+invalid]=(await read())==='2028-02-29' && !/^Saved /.test(await output.innerText());
    }
    await field.press('Tab');
    checks.focus=await page.locator('#day').evaluate(node=>document.activeElement===node);
    await page.keyboard.press('Enter');
    checks.keyboard=await field.inputValue()==='2026-10-15';
    await save.click();
    checks.daySaved=(await read())==='2026-10-15';
  } else throw Error('Unknown case');
  return checks;
}
