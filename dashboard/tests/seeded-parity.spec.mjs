import { expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const base = 'http://127.0.0.1:8000'
const fixtureId = 'FIXTURE-MAPPED'
const screenshots = process.env.PARITY_SCREENSHOTS

async function shot(page, name) {
  if (screenshots) { await mkdir(screenshots,{recursive:true}); await page.screenshot({path:join(screenshots,name+'.png')}) }
}

for (const [width,height,mobile] of [[1440,900,false],[390,844,true]]) {
  test(`seeded real backend case identity, source admission and device ${width}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport:{width,height},isMobile:mobile,hasTouch:mobile,locale:'en-US' })
    const page = await context.newPage()
    test.setTimeout(120000)
    const errors=[],writes=[]
    const device = mobile ? 'mobile_web' : 'desktop'
    const observed = {data: [], identity: [], geometry: [], device: []}
    const observe = (dimension, kind, id, target, detail) =>
      observed[dimension].push({id: device + '.' + id, kind, target, device, outcome:'pass', detail})
    page.on('pageerror', error=>errors.push(error.message))
    page.on('request', request=>{ if(request.method()!=='GET' && request.method()!=='OPTIONS')writes.push(request.method()) })
    await page.route('**/*', route=>/^http:\/\/127\.0\.0\.1:(5173|8000)\//.test(route.request().url())?route.continue():route.abort())
    try {
      const casesResponse=page.waitForResponse(r=>r.url()===base+'/cases'&&r.status()===200)
      const healthResponse=page.waitForResponse(r=>r.url()===base+'/health'&&r.status()===200)
      const geoResponse=page.waitForResponse(r=>r.url()===base+'/geojson'&&r.status()===200)
      await page.goto('/')
      const cases=await (await casesResponse).json(); const health=await (await healthResponse).json(); const geo=await (await geoResponse).json()
      expect(cases.map(c=>c.case_id)).toEqual(['FIXTURE-MAPPED','FIXTURE-UNMAPPED','FIXTURE-MALFORMED'])
      expect(health).toMatchObject({master:3,mapped:1,unmapped:2,candidates:1,candidate_source_rows:2,candidate_excluded_placeholders:1})
      expect(geo.features).toHaveLength(1)
      expect(geo.features[0]).toMatchObject({properties:{case_id:fixtureId},geometry:{type:'Point',coordinates:[-66.4,18.22]}})
      await expect(page.getByTestId('case-count')).toHaveText('3')
      observe('data','route_backend_data','case-health-list','/','Actual cases, health conservation (3/1/2) and displayed count.')
      // The sole synthetic point is at the actual initial camera center. A map
      // click must resolve its canonical case rather than an adjacent record.
      if(mobile) await page.getByRole('button',{name:'Map',exact:true}).click()
      const canvas = page.locator('canvas.maplibregl-canvas')
      await expect(canvas).toBeVisible()
      const box = await canvas.boundingBox()
      const center={x:box.x+box.width/2,y:box.y+box.height/2}
      if (mobile) {
        // Touch contexts have no hover cursor. Tap the expected rendered
        // point until the map layer is ready; each attempt must resolve the
        // single exact synthetic identity, never a guessed neighboring pin.
        await expect.poll(async () => {
          if (await page.getByRole('dialog').isVisible()) return true
          await page.touchscreen.tap(center.x,center.y)
          return page.getByRole('dialog').isVisible()
        }, {timeout:20000, intervals:[1000,1500]}).toBe(true)
      } else {
        await expect.poll(async()=>{
          await page.mouse.move(center.x-16,center.y)
          await page.mouse.move(center.x,center.y)
          return canvas.evaluate(el=>el.style.cursor)
        },{timeout:20000}).toBe('pointer')
        await page.mouse.click(center.x,center.y)
      }
      await expect(page.getByRole('dialog')).toContainText(fixtureId)
      await expect(page.getByRole('dialog')).toContainText('Synthetic mapped case')
      observe('geometry','geometry_round_trip','map-pin','/','Actual one-point GeoJSON and rendered click or touch resolve exact case.')
      await page.getByRole('dialog').getByRole('button',{name:'Close'}).click()
      if(mobile) await page.getByRole('button',{name:'Cases',exact:true}).click()
      const identity = await context.request.get(base+'/cases/'+fixtureId)
      expect(identity.ok()).toBe(true)
      expect(await identity.json()).toEqual(cases[0])
      await page.getByRole('searchbox',{name:'Search cases'}).fill(fixtureId)
      await expect(page.getByTestId('case-count')).toHaveText('1')
      if(mobile) await page.getByRole('list',{name:'Cases'}).getByRole('button').first().click()
      else await page.getByRole('button',{name:fixtureId,exact:true}).press('Enter')
      const detail=page.getByRole('dialog')
      await expect(detail).toContainText(fixtureId)
      await expect(detail).toContainText('Synthetic mapped case')
      observe('identity','identity_round_trip','case-selection','/','Exact detail API equals list record; selected keyboard or touch row resolves same case.')
      await shot(page, width+'-mapped')
      if(screenshots) { await detail.getByRole('region',{name:'Source metadata'}).scrollIntoViewIfNeeded(); await shot(page,width+'-metadata') }
      {
        await expect(detail.getByText('Recorded; content not shown')).toBeVisible()
        await expect(detail.getByText('SHA-256 format recorded; bytes not verified')).toBeVisible()
        expect(await detail.textContent()).not.toContain(cases[0].source_ref)
        expect(await detail.textContent()).not.toContain(cases[0].source_hash)
      }
      await detail.getByRole('button',{name:'Close'}).click()
      await page.getByRole('searchbox',{name:'Search cases'}).fill('FIXTURE-UNMAPPED')
      if(mobile) await page.getByRole('list',{name:'Cases'}).getByRole('button').first().click()
      else await page.getByRole('button',{name:'FIXTURE-UNMAPPED',exact:true}).click()
      await expect(detail).toContainText('FIXTURE-UNMAPPED')
      await expect(detail).toContainText('no coordinates')
      await shot(page,width+'-unmapped')
      await expect(detail.getByText('Not supplied',{exact:true})).toHaveCount(2)
      observe('geometry','geometry_round_trip','unmapped-excluded','/','Unmapped case retains no coordinates and does not add a map feature.')
      await detail.getByRole('button',{name:'Close'}).click()
      await page.getByRole('searchbox',{name:'Search cases'}).fill('FIXTURE-MALFORMED')
      if(mobile) await page.getByRole('list',{name:'Cases'}).getByRole('button').first().click()
      else await page.getByRole('button',{name:'FIXTURE-MALFORMED',exact:true}).click()
      await expect(detail).toContainText('FIXTURE-MALFORMED')
      {
        await expect(detail.getByText('Malformed or unrecognized',{exact:true})).toHaveCount(2)
        expect(await detail.textContent()).not.toContain('never-disclose')
        expect(await detail.textContent()).not.toContain('not-a-digest')
      }
      observe('data','route_backend_data','provenance-availability','/','Recorded, missing and malformed source metadata rendered without revealing raw locators/digests.')
      await detail.getByRole('button',{name:'Close'}).click()
      const statResponse=page.waitForResponse(r=>r.url()===base+'/stats'&&r.status()===200)
      await page.getByRole(mobile?'button':'tab',{name:'Statistics',exact:true}).click()
      expect(await (await statResponse).json()).toMatchObject({total:3,mapped:1,unmapped:2,candidates:1})
      for(const [label,value] of [['Total','3'],['Mapped','1'],['Unmapped','2']]) {
        await expect(page.getByText(label,{exact:true}).locator('..')).toContainText(value)
      }
      observe('data','route_backend_data','statistics','/','Actual API and visible KPI totals agree.')
      const candResponse=page.waitForResponse(r=>r.url()===base+'/candidates'&&r.status()===200)
      await page.getByRole(mobile?'button':'tab',{name:'Candidates',exact:true}).click()
      expect(await (await candResponse).json()).toHaveLength(1)
      await expect(page.getByText('1 candidates in queue')).toBeVisible()
      await expect(page.getByText('FIXTURE-CANDIDATE')).toBeVisible()
      await expect(page.getByText('FIXTURE-PLACEHOLDER')).toHaveCount(0)
      observe('data','route_backend_data','candidate-exclusion','/','Candidate API and displayed queue exclude seeded placeholder.')
      if(mobile) await page.getByRole('button',{name:'Map',exact:true}).click()
      else await page.getByRole('tab',{name:'Cases',exact:true}).click()
      await expect(page.getByRole('region',{name:'Case map'})).toBeVisible()
      await expect(page.locator('canvas.maplibregl-canvas')).toHaveCount(1)
      await expect(page.getByText('1 mapped sightings · colored by evidence tier')).toBeVisible()
      await shot(page,width+'-map')
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
      observe('device','device_route','application-route','/','Case list, map, statistics, candidates and dialog traversed with no horizontal overflow.')
      await page.goto('/fixture-not-found')
      await expect(page.getByText('Page Not Found')).toBeVisible()
      const homeResponse = page.waitForResponse(r=>r.url()===base+'/cases'&&r.status()===200)
      await page.getByRole('button',{name:'Go Home'}).click()
      expect(await (await homeResponse).json()).toHaveLength(3)
      await expect(page.getByTestId('case-count')).toHaveText('3')
      expect(errors).toEqual([]); expect(writes).toEqual([])
      observe('data','route_backend_data','not-found-recovery','*','Not-found UI returns home and reloads actual backend; no data claimed on 404 itself.')
      observe('device','device_route','not-found-route','*','Not-found page and Go Home control work at this viewport.')
      await test.info().attach('runtime-observations', {body: JSON.stringify(observed),contentType:'application/json'})
    } finally { await context.close() }
  })
}
