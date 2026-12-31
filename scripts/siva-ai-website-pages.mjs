/*
 * The website's content for SIVA AI, the chat assistant: one entry per page
 * or section, with its link, a one-line summary and the text a visitor sees
 * there, plus (as `about_siva`) src/data/sivaAiFacts.js, what the assistant
 * knows that no page shows. The chat's Cloudflare Worker
 * (cloudflare/siva-ai/worker.js) reads it from its KV store as
 * website-pages.json, so its answers can go into detail and link to the page
 * they talk about. Apart from one private file in KV, it is all the
 * assistant knows about Siva: the website's data is its only source.
 *
 *   pnpm siva-ai:pages [out.json]
 *
 * writes cloudflare/knowledge-base/knowledge/website-pages.json (not in git,
 * like the other knowledge files). Put its contents in the SIVA_KNOWLEDGE KV
 * namespace under the key website-pages.json; the chat uses it within 5
 * minutes. Run it again after changing the website's content (the workflow
 * .github/workflows/siva-ai-knowledge.yml does that and the upload after each
 * push to main, once its Cloudflare settings are in GitHub). Each page's
 * text is a list of lines, so it can also be edited in KV by hand (running
 * this again replaces those edits).
 *
 * The data modules are loaded through Vite (ssrLoadModule) exactly as the
 * pages load them, so ride ids, vlog ids, blog slugs and the ride totals
 * match the site. Only content the pages actually show goes in: config.json
 * `skills` (never rendered), photo captions (file names), the emergency page,
 * the design pickers and the old /garage page are left out, as are email
 * addresses and phone numbers, which the site only puts behind links.
 */

import { pathToFileURL } from 'node:url'

const OUT_FILE = 'cloudflare/knowledge-base/knowledge/website-pages.json'
const SITE ='https://sivashanmugavadivel.in'
const MAX_PAGE_CHARS = 8000

// Template text still waiting to be written ("[One or two sentences…]").
const isPlaceholder = (s) => /^\s*\[[\s\S]*\]\s*$/.test(s)

// A string worth showing: trimmed, not empty, not a placeholder.
function txt(value) {
  if (value == null) return ''
  const s = String(value).trim()
  return s && !isPlaceholder(s) ? s : ''
}

// Markdown to plain text: images go, links keep only their words.
function plain(value) {
  return txt(value)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\*\*|__/g, '')
    .trim()
}

const join = (...parts) => parts.flat().filter(Boolean).join('\n')
const bullets = (items) => items.map(txt).filter(Boolean).map((s) => `- ${s}`).join('\n')
const field = (label, value) => (txt(value) ? `${label}: ${txt(value)}` : '')
const heading = (s) => (txt(s) ? `\n## ${txt(s)}` : '')

// Headings with nothing under them (their text was all placeholders) go.
function dropEmptyHeadings(text) {
  const lines = text.split('\n')
  const next = (i) => lines.slice(i + 1).find((l) => l.trim())
  return lines.filter((l, i) => !l.startsWith('## ') || (next(i) && !next(i).startsWith('## '))).join('\n')
}

function page(section, title, path, summary, keywords, ...text) {
  const body = dropEmptyHeadings(join(...text)).replace(/\n{3,}/g, '\n\n').trim()
  return {
    section,
    title: txt(title),
    url: SITE + path,
    summary: txt(summary).slice(0, 200),
    keywords: [...new Set(keywords.map((k) => String(k).toLowerCase()))],
    text: body.length > MAX_PAGE_CHARS ? `${body.slice(0, MAX_PAGE_CHARS)}…` : body,
  }
}

/* ── Home ─────────────────────────────────────────────────────────────── */

function homePages(cfg) {
  const { hero = {}, about = {}, travel = {}, music = {}, faq = [] } = cfg

  const home = page('Home', 'Home', '/',
    'Siva\'s home page: a short introduction, highlights, videos, music, the travel map and FAQ.',
    ['home', 'introduction', 'highlights'],
    field('Headline', hero.headline || cfg.personal?.name),
    txt(hero.subtext || cfg.personal?.bio),
    heading(about.heading),
    (about.paragraphs || []).map(plain),
    heading('Highlights'),
    bullets((about.highlights || []).map((h) => `${txt(h.label)}: ${txt(h.desc)}`)),
  )

  // The world map: home town, cities and the routes between them.
  const countries = cfg.countryInfo || {}
  const cities = (cfg.places || []).reduce((by, p) => {
    const name = countries[p.country]?.name || 'Other'
    ;(by[name] ||= []).push(txt(p.label))
    return by
  }, {})
  const placeName = (key) => txt(travel.places?.[key]?.label) || key
  const travelPage = page('Home', `Travels: ${txt(travel.heading) || 'Where the Road Has Taken Me'}`, '/',
    'The world map on the home page: the places Siva has travelled to and the routes between them.',
    ['travel', 'travels', 'journeys', 'places', 'countries', 'map', 'world', 'trip'],
    txt(travel.subtext),
    field('Home town', placeName(travel.home)),
    field('Countries visited', (cfg.visitedCountries || []).map((id) => countries[id]?.name || id).join(', ')),
    heading('Cities on the map'),
    bullets(Object.entries(cities).map(([country, list]) => `${country}: ${list.join(', ')}`)),
    heading('Routes'),
    bullets((travel.routes || []).map((r) => `${txt(r.label)}: ${(r.legs || []).map((l) => `${placeName(l.from)} → ${placeName(l.to)} by ${l.mode}`).join(', ')}`)),
  )

  const songs = (music.songs || []).filter((s) => s.enabled !== false)
  const musicPage = page('Home', 'Music Siva enjoys', '/',
    `${txt(music.playlistLabel) || 'Music'} on the home page: the songs Siva is listening to.`,
    ['music', 'songs', 'playlist', 'listening'],
    bullets(songs.map((s) => `${txt(s.title)} by ${txt(s.artist)}${txt(s.movie) ? ` (${txt(s.movie)})` : ''}`)),
  )

  const faqPage = page('Home', 'FAQ: Frequently Asked Questions', '/',
    'Fun questions and Siva\'s answers (in Tanglish) from the home page.',
    ['faq', 'questions', 'food', 'coffee', 'tea', 'single', 'personality'],
    faq.map((f) => `Q: ${txt(f.q)}\nA: ${txt(f.a)}`).join('\n\n'),
  )

  return [home, travelPage, musicPage, faqPage]
}

/* ── About ────────────────────────────────────────────────────────────── */

function aboutPages(cfg) {
  const { personal = {}, about = {}, journey = [], development = {}, hometown = {}, skillLevels = [] } = cfg

  const aboutPage = page('About', 'About Siva', '/about',
    `${txt(personal.name)}: ${txt(personal.tagline)}. His story, from industrial automation to building digital experiences.`,
    ['about', 'bio', 'biography', 'story', 'who'],
    field('Name', personal.name),
    field('Tagline', personal.tagline),
    field('Location', personal.location),
    txt(personal.bio),
    heading(about.bioHeading),
    (about.bioParagraphs || []).map(plain),
    heading(about.ctaHeading),
    txt(about.ctaSubtext),
  )

  const journeyPage = page('About', 'Experience & Education (Journey)', '/about',
    'Siva\'s career and education timeline: roles, organisations, years and highlights.',
    ['experience', 'education', 'career', 'job', 'work', 'journey', 'timeline', 'company', 'role'],
    journey.map((j) => join(
      `\n## ${txt(j.role)}`,
      field('Organisation', j.org),
      field('Years', j.year),
      txt(j.desc),
      bullets(j.highlights || []),
      field('Tags', (j.tags || []).join(', ')),
    )),
  )

  const STATUS = { beta: 'Beta', development: 'In Development', play_testing: 'Testing on Play Store' }
  const phases = development.phases || []
  const devPage = page('About', `Apps Siva is building: ${txt(development.heading)}`, '/about',
    `Apps and projects Siva is building: ${(development.items || []).map((i) => txt(i.title)).join(', ')}.`,
    ['apps', 'app', 'projects', 'building', 'development', ...(development.items || []).flatMap((i) => txt(i.title).split(/\s+/))],
    txt(development.subtext),
    (development.items || []).map((i) => join(
      `\n## ${txt(i.title)}`,
      txt(i.tagline),
      field('Platform', i.platform),
      field('Status', STATUS[i.status] || i.status),
      field('Current phase', phases[i.currentPhase]),
      txt(i.desc),
      field('Built with', (i.tags || []).join(', ')),
      (i.buttons || []).filter((b) => b.url && txt(b.note)).map((b) => `${txt(b.note)} (link on the About page)`),
    )),
  )

  const hometownPage = page('About', `Hometown: ${txt(hometown.heading)}`, '/about',
    `${txt(hometown.heading)}, ${txt(hometown.subtext)}: where Siva's roots are.`,
    ['hometown', 'home', 'town', 'village', 'roots', 'kangayam', 'kangeyam', 'native'],
    txt(hometown.subtext),
    txt(hometown.description),
  )

  const lifePage = page('About', 'Life: now, principles and fun side', '/about',
    'What Siva is focused on now, the principles he believes in, and his life beyond work.',
    ['now', 'focus', 'principles', 'values', 'fun', 'hobbies', 'interests', 'beyond'],
    ['now', 'principles', 'funSide'].map((k) => about[k] && join(heading(about[k].heading), bullets(about[k].items || []))),
  )

  const skillsPage = page('About', 'Skills & Expertise', '/about',
    'Siva\'s skills with the levels shown on the About page (PLC, automation, OPC UA, .NET, React and more).',
    ['skills', 'skill', 'expertise', 'technologies', 'tech', 'stack', 'levels'],
    bullets(skillLevels.map((s) => `${txt(s.name)}: ${s.level}%`)),
  )

  return [aboutPage, journeyPage, devPage, hometownPage, lifePage, skillsPage]
}

/* ── Contact, gallery, videos ─────────────────────────────────────────── */

const SOCIAL_NAMES = {
  instagram: 'Instagram', youtube: 'YouTube', linkedin: 'LinkedIn', facebook: 'Facebook',
  facebookPage: 'Facebook page', twitter: 'X (Twitter)', github: 'GitHub',
}

function contactPage(cfg) {
  const social = cfg.social || {}
  return page('Contact', 'Contact & social media', '/contact',
    'How to reach Siva: the contact form and email link, response time, and his social media accounts.',
    ['contact', 'reach', 'email', 'message', 'hire', 'social', 'instagram', 'youtube', 'linkedin', 'facebook', 'twitter', 'github', 'whatsapp'],
    'Visitors can send a message with the contact form on the Contact page, or use its email link.',
    field('Location', cfg.personal?.location),
    field('Time zone', cfg.contact?.timezone),
    'Response time: within 24 hours.',
    heading('Social media'),
    bullets(Object.entries(social).map(([k, v]) => txt(v?.handle) && `${SOCIAL_NAMES[k] || k}: ${txt(v.handle)}`)),
    cfg.whatsapp?.href ? '- WhatsApp: the WhatsApp button on the site' : '',
  )
}

function galleryPage(cfg, gallery) {
  const counts = gallery.reduce((by, p) => ({ ...by, [p.category]: (by[p.category] || 0) + 1 }), {})
  return page('Gallery', 'Gallery: My Visual Diary', '/gallery',
    `Siva's photo gallery (${gallery.length} photos) and 360° interactive panoramas.`,
    ['gallery', 'photos', 'photography', 'pictures', 'images', '360', 'panorama'],
    field('Photo categories', Object.entries(counts).map(([c, n]) => `${c} (${n})`).join(', ')),
    heading('360° Interactive Views'),
    bullets((cfg.gallery?.panoramas || []).map((p) => `${txt(p.title)} (${txt(p.location)}): ${txt(p.caption)}`)),
    cfg.gallery?.shutterstockUrl ? 'Some of his photos are on Shutterstock (link on the Gallery page).' : '',
  )
}

function videoPages(cfg) {
  const all = cfg.videos || []
  const videos = all.filter((v) => v.type === 'video')
  const shorts = all.filter((v) => v.type === 'short')
  const byCategory = shorts.reduce((by, s) => {
    ;(by[txt(s.category) || 'Other'] ||= []).push(`${txt(s.title)}${s.fav ? ' (favourite)' : ''}`)
    return by
  }, {})

  return [
    page('Videos', 'Videos', '/videos',
      `Siva's YouTube videos: ${videos.map((v) => txt(v.title)).join('; ')}.`,
      ['videos', 'video', 'youtube', 'unboxing', 'watch', 'channel'],
      videos.map((v) => join(`\n## ${txt(v.title)}`, field('Date', v.date), txt(v.description), field('Tags', (v.tags || []).join(', ')))),
      heading('Instagram'),
      field('Reel categories', [...new Set((cfg.instagram || []).map((i) => txt(i.category)).filter(Boolean))].join(', ')),
    ),
    page('Videos', 'YouTube Shorts', '/videos',
      `${shorts.length} YouTube Shorts on the Videos page, by topic: ${Object.keys(byCategory).join(', ')}.`,
      ['shorts', 'short', 'youtube', 'reels', ...Object.keys(byCategory)],
      Object.entries(byCategory).map(([c, list]) => join(`\n## ${c}`, bullets(list))),
    ),
  ]
}

/* ── Blog ─────────────────────────────────────────────────────────────── */

function sectionText(s) {
  switch (s.type) {
    case 'text': case 'callout': return plain(s.body)
    case 'image': case 'video': return join(heading(s.heading), plain(s.caption))
    case 'ingredient-group': return join(heading(s.heading), bullets(s.items || []))
    case 'steps': return join(heading(s.heading), (s.items || []).map((i) => `${i.step}. ${txt(i.title)}${txt(i.title) && txt(i.body) ? ': ' : ''}${plain(i.body)}`))
    case 'nutrition': return join(heading(s.heading), bullets((s.rows || []).map((r) => `${txt(r.nutrient)}: ${txt(r.amount)}`)), plain(s.notes), field('Score', s.score))
    case 'places': return join(heading(s.heading), bullets((s.items || []).map((i) => `${txt(i.name)}: ${plain(i.description)}${txt(i.tip) ? ` Tip: ${plain(i.tip)}` : ''}`)))
    case 'gallery': case 'shorts': case 'instagram': return heading(s.heading)
    default: return ''
  }
}

async function blogPages(load, cfg) {
  const { loadAllPosts, loadPost } = await load('/src/hooks/usePosts.js')
  const posts = await Promise.all((await loadAllPosts()).map((p) => loadPost(p.slug)))
  const META = ['cookTime', 'difficulty', 'servings', 'location', 'duration']

  const list = page('Blog', 'Blog', '/blog',
    `Siva's blog: ${posts.length} posts on ${[...new Set(posts.map((p) => p.frontmatter.category))].join(' and ')}.`,
    ['blog', 'posts', 'articles', 'writing', 'recipes', ...posts.map((p) => p.frontmatter.category)],
    bullets(posts.map(({ frontmatter: f }) => `${txt(f.title)} (${txt(f.date)}, ${txt(f.category)}): ${txt(f.excerpt)}`)),
  )

  const each = posts.map(({ slug, frontmatter: f, sections = [], meta = {} }) => page('Blog', txt(f.title), `/blog/${slug}`,
    `${txt(f.category)} post, ${txt(f.date)}: ${txt(f.excerpt)}`,
    ['blog', 'post', f.category, ...(f.tags || [])],
    field('Date', f.date),
    field('Category', f.category),
    field('Author', f.author || cfg.personal?.name),
    field('Tags', (f.tags || []).join(', ')),
    META.map((k) => field(k.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase()), meta[k] ?? f[k])),
    txt(f.excerpt),
    sections.map(sectionText),
  ))

  return [list, ...each]
}

/* ── My Garage ────────────────────────────────────────────────────────── */

async function garagePages(load) {
  const [specs, accessories, ridesMod, vlogsMod, garage, mileage, maintenance] = await Promise.all([
    load('/src/data/bear650Specs.js'), load('/src/data/accessories.js'), load('/src/data/rides.js'),
    load('/src/data/vlogs.js'), load('/src/data/garage.js'), load('/src/data/mileage.js'), load('/src/data/maintenance.js'),
  ])

  const bike = page('My Garage', 'My Garage: Siva\'s bike, the Royal Enfield Bear 650', '/mygarage',
    'Siva\'s motorcycle, a Royal Enfield Bear 650: its specs, plus his rides, vlogs, mileage, service log and accessories.',
    ['garage', 'bike', 'motorcycle', 'bear', '650', 'royal', 'enfield', 'specs', 'specifications'],
    'Sections on this page: Accessories & Add-ons, Vlogs, Ride Gallery, Rides & Routes, Mileage, Dream Garage journey, Service & Maintenance, Follow the Journey.',
    (specs.SPEC_STOPS || []).map((s) => join(
      `\n## ${txt(s.title)} (${txt(s.view)})`,
      txt(s.blurb),
      bullets((s.stats || []).map(([k, v]) => `${k}: ${v}`)),
      bullets((s.pins || []).map((p) => `${txt(p.label)}: ${txt(p.value)}. ${txt(p.detail)}`)),
    )),
  )

  const store = page('My Garage', 'Accessories & Add-ons (The Storefront)', '/mygarage/storefront',
    `The ${accessories.accessoryCount ?? ''} accessories fitted to Siva's Bear 650 and where each was bought.`,
    ['accessories', 'accessory', 'add-ons', 'gear', 'storefront', 'camera', 'insta360', 'parts', 'buy'],
    txt(accessories.accessoriesNote),
    (accessories.accessoryCategories || []).map((c) => join(
      `\n## ${txt(c.label)}`,
      bullets((c.items || []).map((i) => `${txt(i.name)}${txt(i.desc) ? `: ${txt(i.desc)}` : ''}${i.featured ? ' (headline pick)' : ''}. Bought from: ${(i.links || []).map((l) => txt(l.vendor)).filter(Boolean).join(', ') || 'link coming soon'}`)),
    )),
  )

  // Rides
  const modeLabel = (key) => (ridesMod.RIDE_MODES || []).find((m) => m.key === key)?.label || key
  const rides = ridesMod.ridesInOrder()
  const rideUrl = (r) => `/mygarage/rides/${encodeURIComponent(r.id)}`
  const route = (r) => `${txt(r.fromCity) || txt(r.fromPlace)} → ${txt(r.destCity) || txt(r.destPlace)}${r.roundTrip ? ' (round trip)' : ''}`

  const rideList = page('My Garage', 'Rides & Routes', '/mygarage/rides',
    `All ${rides.length} of Siva's rides on the Bear 650: completed, upcoming and planned, with totals.`,
    ['rides', 'ride', 'routes', 'route', 'trips', 'journeys', 'road', 'touring'],
    txt(ridesMod.ridesNote),
    heading('Totals (completed rides)'),
    bullets((ridesMod.rideSummary?.stats || []).map(([k, v]) => `${k}: ${v}`)),
    heading('All rides'),
    bullets(rides.map((r) => `${txt(r.name)} (${modeLabel(r.mode)}${txt(r.date) ? `, ${txt(r.date)}` : ''}${txt(r.distance) ? `, ${txt(r.distance)}` : ''}): ${route(r)}. Page: ${SITE}${rideUrl(r)}`)),
  )

  const ridePages = rides.map((r) => page('Rides', `Ride: ${txt(r.name)}`, rideUrl(r),
    `${modeLabel(r.mode)} ride${txt(r.date) ? ` on ${txt(r.date)}` : ''}: ${route(r)}. ${txt(r.description)}`,
    ['ride', ...txt(r.name).split(/\s+/), r.fromCity, r.destCity, ...(r.via || []), ...(r.highlights || [])],
    field('Status', modeLabel(r.mode)),
    txt(r.subtitle),
    field('Date', r.date),
    field('Distance', r.distance),
    field('Riding time', r.time),
    field('Estimated time', r.estimateTime),
    field('From', [txt(r.fromPlace), txt(r.fromCity)].filter(Boolean).join(', ')),
    field('To', [txt(r.destPlace), txt(r.destCity)].filter(Boolean).join(', ')),
    r.roundTrip ? 'Round trip.' : '',
    field('Via', (r.via || []).join(', ')),
    field('Stops', (r.stops || []).map((s) => txt(s.label)).join(' → ')),
    field('States', (r.states || []).join(', ')),
    r.organizer && r.organizer !== 'Self' ? field('Organised by', r.organizer) : '',
    field('Rating', r.rating),
    txt(r.description),
    txt(r.story),
    (r.highlights || []).length ? join(heading('Highlights'), bullets(r.highlights)) : '',
    (r.compliments || []).length ? join(heading('Compliments'), bullets(r.compliments.map((c) => (typeof c === 'string' ? c : Object.values(c).filter((x) => typeof x === 'string').join(': '))))) : '',
    r.stats ? join(heading('Stats'), bullets(Object.entries(r.stats).map(([k, v]) => `${k}: ${v}`))) : '',
  ))

  // Vlogs
  const vlogs = vlogsMod.vlogs || []
  const vlogUrl = (v) => `/mygarage/vlogs/${encodeURIComponent(v.id)}`
  const vlogList = page('My Garage', 'All Vlogs', '/mygarage/vlogs',
    `Siva's ride vlogs: ${vlogs.map((v) => txt(v.title)).join('; ')}.`,
    ['vlogs', 'vlog', 'films', 'insta360', 'youtube', 'videos'],
    txt(vlogsMod.vlogsNote),
    bullets(vlogs.map((v) => `${txt(v.title)} (${v.kind}${txt(v.when?.label) ? `, ${txt(v.when.label)}` : ''}): ${txt(v.excerpt) || txt(v.subtitle)}. Page: ${SITE}${vlogUrl(v)}`)),
  )

  const vlogPages = vlogs.map((v) => page('Vlogs', `Vlog: ${txt(v.title)}`, vlogUrl(v),
    `${v.kind}${txt(v.when?.label) ? `, ${txt(v.when.label)}` : ''}: ${txt(v.excerpt) || txt(v.subtitle)}`,
    ['vlog', ...txt(v.title).split(/\s+/), v.category, ...(v.tags || [])],
    txt(v.subtitle),
    field('Type', v.kind),
    field('Date', v.when?.label),
    field('Category', v.category),
    field('Length', v.duration),
    field('Views', v.views),
    (v.description || []).map((b) => (b.type === 'heading' ? heading(b.text) : b.type === 'quote' ? (txt(b.text) && `"${txt(b.text)}"${txt(b.cite) ? ` (${txt(b.cite)})` : ''}`) : plain(b.text))),
    (v.videos || []).length ? join(heading('Videos'), bullets(v.videos.map((x) => `${txt(x.title)}${txt(x.caption) ? `: ${txt(x.caption)}` : ''}${txt(x.duration) ? ` (${txt(x.duration)})` : ''}`))) : '',
    v.ride ? join(heading('The ride'), `${txt(v.ride.name)}: ${route(v.ride)}${txt(v.ride.distance) ? `, ${txt(v.ride.distance)}` : ''}${txt(v.ride.date) ? `, ${txt(v.ride.date)}` : ''}. Page: ${SITE}${rideUrl(v.ride)}`) : '',
  ))

  const { MILEAGE: m = {}, MILEAGE_COPY: mc = {}, MILEAGE_BIKE: mb = {} } = mileage
  const mileagePage = page('My Garage', 'Bear 650 Mileage', '/mygarage#mileage',
    `The Bear 650's real-world mileage: ${m.kmpl} km/l, measured by Siva.`,
    ['mileage', 'fuel', 'economy', 'kmpl', 'efficiency', 'petrol', 'range', 'tank'],
    txt(mc.note),
    field('Mileage', m.kmpl && `${m.kmpl} km/l (claimed ${mb.claimed} km/l, ${m.vsClaimed}% vs claimed)`),
    field('How it was measured', m.method),
    field('Measured on', m.date),
    field('Odometer', m.odo && `${m.odo} km`),
    field('Fuel', mb.grade),
    field('Fuel price', m.rate && `${mb.currency}${m.rate}/l`),
    field('Tank', mb.tank && `${mb.tank} l, about ${mb.currency}${m.tankCost} to fill, range about ${m.range} km`),
    field('Cost per km', m.costPerKm && `${mb.currency}${m.costPerKm}`),
  )

  const journey = page('My Garage', 'Dream Garage: The Journey Line', '/mygarage#journey',
    'Every vehicle in Siva\'s life so far, from his first bicycle, and the ones he dreams of.',
    ['dream', 'garage', 'journey', 'vehicles', 'bicycle', 'first', 'bikes', 'owned', 'wishlist'],
    (garage.garageJourney || []).map((j) => `${txt(j.chapter)}. ${txt(j.name)} (${txt(j.type)}, ${txt(j.ccLabel)}, ${txt(j.status)}): ${txt(j.note)}`),
  )

  const service = page('My Garage', txt(maintenance.maintenanceTitle) || 'Service & Maintenance', '/mygarage#maintenance',
    'The Bear 650\'s service log: every service, what was done and what it cost.',
    ['service', 'maintenance', 'servicing', 'cost', 'oil', 'workshop', 'repair', 'bill'],
    txt(maintenance.maintenanceNote),
    field('Bike', maintenance.maintenanceOwner),
    bullets((maintenance.maintenanceStats || []).map(([k, v]) => `${k}: ${v}`)),
    (maintenance.services || []).map((s) => join(
      `\n## ${txt(s.name)} (${txt(s.date)})`,
      txt(s.summary),
      field('Type', s.type),
      field('Workshop', s.workshop),
      field('Odometer', s.odometer && `${s.odometer} km`),
      bullets((s.items || []).map((i) => `${txt(i.label)} (${txt(i.qty)}): ${maintenance.money ? maintenance.money(i.amount) : i.amount}`)),
      field('Total', maintenance.money ? maintenance.money(s.total) : s.total),
      field('Next service due', s.nextDue && [s.nextDue.km && `${s.nextDue.km} km`, s.nextDue.date].filter(Boolean).join(' or ')),
      txt(s.notes),
    )),
  )

  return [bike, store, rideList, ...ridePages, vlogList, ...vlogPages, mileagePage, journey, service]
}

/* ── All of it ────────────────────────────────────────────────────────── */

/* `load` imports a site module the way Vite does: (id) => server.ssrLoadModule(id).
   The privacy policies (/privacy, /appshare/privacy-policy.html) are left out. */
async function buildWebsitePages(load) {
  const cfg = (await load('/src/data/config.json')).default
  const gallery = (await load('/src/data/gallery.json')).default
  const facts = (await load('/src/data/sivaAiFacts.js')).default

  const pages = [
    ...homePages(cfg),
    ...aboutPages(cfg),
    contactPage(cfg),
    galleryPage(cfg, gallery),
    ...videoPages(cfg),
    ...(await blogPages(load, cfg)),
    ...(await garagePages(load)),
  ].filter((p) => p.title && p.text)

  // Laid out like the other knowledge files in KV.
  return {
    schema_version: '1.0',
    category: 'website_pages',
    visibility: 'public',
    last_compiled: new Date().toISOString().slice(0, 10),
    source: `Made from ${SITE} by pnpm siva-ai:pages. Links must start with ${SITE}.`,
    pages: pages.map((p) => ({ ...p, text: p.text.split('\n') })),
    // What the pages don't show (src/data/sivaAiFacts.js), as it is.
    about_siva: facts,
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { createServer } = await import('vite')
  const { mkdir, writeFile } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  const out = process.argv[2] || OUT_FILE
  const server = await createServer({
    configFile: false, root: process.cwd(), logLevel: 'error', appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
  })
  try {
    const data = await buildWebsitePages((id) => server.ssrLoadModule(id))
    const json = JSON.stringify(data, null, 2)
    await mkdir(dirname(out), { recursive: true })
    await writeFile(out, `${json}\n`)
    for (const p of data.pages) {
      console.log(`${String(p.text.join('\n').length).padStart(5)}  ${p.url.replace(SITE, '') || '/'}  ${p.title}`)
    }
    console.log(`\n${data.pages.length} pages and ${Object.keys(data.about_siva).length} topics from sivaAiFacts.js, ${(json.length / 1024).toFixed(0)} KB → ${out}`)
    console.log('Put its contents in Cloudflare KV (SIVA_KNOWLEDGE) under the key website-pages.json.')
  } finally {
    await server.close()
  }
}
