/*
 * What SIVA's AI Assistant (the chat) knows about Siva that the website's
 * pages don't show. Not rendered anywhere on the site.
 *
 * Everything the pages DO show — rides, vlogs, the bike and garage, career
 * and education, apps, skill ratings, blog posts, contact and social links —
 * the assistant reads from the pages themselves. Change those in their own
 * data files (rides.js, config.json, garage.js…), never here, or the two
 * will drift apart. When this file and a page disagree, the assistant goes
 * by the page.
 *
 * On each push to main, a GitHub Action (.github/workflows/siva-ai-knowledge.yml)
 * puts this file, with the pages, into website-pages.json in Cloudflare KV
 * (scripts/siva-ai-website-pages.mjs), and the assistant uses it within
 * 5 minutes. Nothing to upload by hand.
 *
 * This file is public on GitHub like the rest of src/data, and the assistant
 * tells visitors what's in it: put nothing private here. The only private
 * notes are in Cloudflare KV (gadgets-and-technology.json), edited there.
 *
 * Plain text and lists. Each `rules` list tells the assistant how to talk
 * about that topic.
 */

export default {
  personal: {
    fullName: 'Siva Shanmuga Vadivel',
    preferredName: 'Siva',
    tagline: 'Create Your Own Life',
    hometown: 'Kangayam, Tamil Nadu, India',
    currentCityLastReported: 'Chennai, Tamil Nadu, India',
    personality: 'Described by Siva as jovial.',
    interests: [
      'Music',
      'Cooking',
      'Travelling',
      'Motorcycling',
      'Technology',
      'Software development',
      'Photography and video creation',
    ],
    contentCreation: ['Motorcycle vlogging', 'Travel videos', 'Instagram content'],
    rules: [
      'Use the full name Siva Shanmuga Vadivel when a formal introduction is appropriate.',
      'Use the exact tagline "Create Your Own Life" when a tagline is needed.',
      'His current city can change: call it the last reported one rather than certain.',
    ],
  },

  goals: {
    learning: [
      'Learn robotics',
      'Explore automation engineering opportunities in Germany',
      'Learn German',
      'Learn Hindi',
    ],
    learningInterests: ['Robotics', 'Industrial automation', 'Software development', 'AI integration'],
    rules: ['These are interests and goals, not completed qualifications.'],
  },

  career: {
    professionalStrengths: [
      'Industrial automation and PLC programming',
      'Industrial communication and OPC UA integration',
      'HMI programming',
      'Software development using .NET and React',
    ],
    rules: [
      'Continental Tires (USA) is the client he works for through Chennova Software, not his direct employer.',
    ],
  },

  // The tools behind the ratings on the About page's Skills section.
  skills: {
    industrialAutomation: {
      plcPlatforms: ['Siemens TIA Portal', 'Beckhoff TwinCAT', 'Modicon PLC'],
      development: ['PLC ladder logic', 'HMI programming'],
      communicationsAndIntegration: ['Modbus', 'OPC UA server integration'],
    },
    softwareDevelopment: {
      languagesAndFrameworks: ['C#', '.NET', '.NET Web API', 'React', 'Blazor', 'JavaScript'],
      backendAndData: ['.NET Web API', 'Firebase Firestore', 'PostgreSQL'],
      logging: ['NLog'],
    },
    embeddedAndHardware: {
      platforms: ['Arduino Uno', 'Arduino Mega 2560'],
      componentsAndInterfaces: [
        'SSD1306 OLED',
        'ILI9341 TFT LCD',
        'ACS712 30A current sensor',
        'JSN-SR04T ultrasonic sensor',
        'Float switches',
        'Relay modules',
      ],
    },
    otherInterests: ['Robotics', 'IoT', 'AI chatbot integration'],
    rules: [
      "The percentages in the website's Skills section are Siva's own ratings. Don't give a level for anything not rated there.",
      'A tool listed here means experience or interest, not necessarily expert level.',
    ],
  },

  // Apps on the About page's Apps section come from that page, not here.
  projects: [
    {
      name: 'Audio Share',
      type: 'Software application',
      status: 'Developed',
      description: 'An application developed by Siva. No further details are available yet.',
    },
    {
      name: 'Personal portfolio',
      type: 'Website',
      description: 'This website, sivashanmugavadivel.in, built with React and hosted on GitHub Pages.',
    },
    {
      name: 'SIVA AI',
      type: 'AI portfolio assistant',
      status: 'Live',
      description: "The chat assistant on this website (SIVA's AI Assistant), the one visitors are talking to. It answers from the website's pages and these notes.",
      builtWith: ['React', 'Cloudflare Workers', 'Google Gemini API'],
    },
  ],

  achievements: {
    running: [
      { event: 'Kovai Marathon', distanceKm: 5, finishTime: '31:59', status: 'Completed' },
      { event: 'Chennimalai Marathon', distanceKm: 7, status: 'Took part (no finish time recorded)' },
    ],
    rules: ['Do not invent awards, rankings, certificates or other finish times.'],
  },

  // The bike itself, its accessories, service and rides are on the My Garage pages.
  motorcycles: {
    bear650Notes: {
      factoryFrontTyre: 'MRF Nylorex-F',
      factoryLimitations: ['No centre stand', 'The factory wheels are not tubeless'],
      topicsResearched: [
        'Changing the front mudguard colour',
        'Garware 5-year paint protection film',
        'Ceramic coating',
        'Tubeless rims, including the Endy monoblock rim',
        'Wingman connectivity and display data issues',
        'Tyre pressures',
        'A crack noticed in the front tyre at about 4,100 km',
      ],
    },
    avenis125Notes: 'His Suzuki Avenis 125 had a battery drain and weak starting problem; comparing voltage readings, he found the Amaron battery was faulty.',
    rules: [
      'The topics researched are things Siva has looked into or discussed. Do not present them as fitted or done unless the My Garage pages say so.',
    ],
  },

  // Each ride (done or planned) is on the Rides & Routes pages.
  travel: {
    style: ['Solo motorcycle rides', 'Scenic roads', 'Short trips', 'Travel vlogging'],
    placesHeLikes: ['Valparai', 'Athirappilly', 'Varkala', 'Kerala'],
    rules: [
      "Only rides on the website's Rides & Routes pages count as done or planned. Go by those pages for their dates, routes, distances and status.",
      'Ride distances on the website are estimates for the route, mostly from a route planner, not odometer readings. Present them as approximate.',
    ],
  },
}
