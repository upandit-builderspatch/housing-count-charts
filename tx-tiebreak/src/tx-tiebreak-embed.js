/**
 * TDHCA 2026 §11.7(2) Amenities Tie-Breaker Calculator Embed
 *
 * Browser-based calculator that:
 * 1. Takes a Texas site address (with autocomplete)
 * 2. Finds nearest park, ISD school, grocery, library (3 candidates each)
 * 3. Displays on a Google Map with editable site boundary points
 * 4. Calculates the tie-breaker total in real-time
 * 5. Ranks the result among 2026 applications at the same score
 *
 * No server required. Uses Google Maps JavaScript API (Places + Geocoding).
 * Data: static JSON files (schools, libraries) + Places API (parks, groceries)
 */

import { tdhcaDistanceFeet, computeTiebreaker, isTied, formatDistance } from './tx-tiebreak.js';

// Configuration
const CONFIG = {
  apiKey: window.TX_TIEBREAK_API_KEY || '', // Set by Webflow embed or env
  defaultZoom: 15,
  // Determine data URL based on environment
  baseDataUrl: (() => {
    const host = window.location.hostname;
    console.log('Config: detected hostname =', host);
    // Local testing only
    if (host === 'localhost' || host === '127.0.0.1') {
      console.log('Config: using local path ./public/');
      return './public/';
    }
    // All production (GitHub Pages or Webflow via CNAME) use GitHub Pages URL
    console.log('Config: using GitHub Pages URL');
    return 'https://upandit-builderspatch.github.io/housing-count-charts/tx-tiebreak/public/';
  })(),
  colors: {
    park: '#2ecc71',
    school: '#3498db',
    grocery: '#e74c3c',
    library: '#9b59b6'
  }
};

const FEATURE_NAMES = {
  park: 'Park',
  school: 'Public School (ISD)',
  grocery: 'Full-Service Grocery',
  library: 'Public Library'
};

let state = {
  address: '',
  siteLatLng: null,
  selectedFeatures: {
    park: null,
    school: null,
    grocery: null,
    library: null
  },
  distances: {
    park: null,
    school: null,
    grocery: null,
    library: null
  },
  disqualified: {
    park: false,
    school: false,
    grocery: false,
    library: false
  },
  competitionGroup: null,
  expectedScore: 170,
  applications: [],
  staticData: {
    schools: [],
    libraries: []
  },
  map: null,
  geocoder: null,
  placesService: null,
  markers: {}
};

/**
 * Initialize the calculator on page load
 */
export async function initCalculator() {
  console.log('Initializing TX Tie-Breaker Calculator...');

  // Load static data (schools, libraries)
  await loadStaticData();

  // Build UI
  buildUI();

  // Load benchmark applications
  await loadApplications();

  // Read and apply query parameters
  applyQueryParameters();

  console.log('Calculator initialized');
}

/**
 * Read URL query parameters and auto-populate form
 * Supports: ?address=...&region=...
 */
function applyQueryParameters() {
  const params = new URLSearchParams(window.location.search);

  const address = params.get('address');
  const region = params.get('region');

  // Auto-fill address if provided
  if (address) {
    const addressInput = document.getElementById('tx-address-input');
    if (addressInput) {
      addressInput.value = decodeURIComponent(address);
    }
  }

  // Auto-select region if provided
  if (region) {
    const groupSelect = document.getElementById('tx-group-select');
    if (groupSelect) {
      groupSelect.value = region;
      state.competitionGroup = region;
    }
  }

  // Auto-trigger lookup if address is provided
  if (address) {
    setTimeout(() => {
      lookupAddress();
    }, 500);
  }
}

/**
 * Load schools and libraries from static JSON files
 */
async function loadStaticData() {
  try {
    const schoolsUrl = `${CONFIG.baseDataUrl}schools_isd_tx.json`;
    const librariesUrl = `${CONFIG.baseDataUrl}libraries_tx.json`;
    console.log('Loading data from:', schoolsUrl);

    const [schoolsResp, librariesResp] = await Promise.all([
      fetch(schoolsUrl),
      fetch(librariesUrl)
    ]);

    if (schoolsResp.ok) {
      const schoolsData = await schoolsResp.json();
      state.staticData.schools = schoolsData.schools || [];
      console.log(`Loaded ${state.staticData.schools.length} schools`);
    }

    if (librariesResp.ok) {
      const librariesData = await librariesResp.json();
      state.staticData.libraries = librariesData.libraries || [];
      console.log(`Loaded ${state.staticData.libraries.length} libraries`);
    }
  } catch (err) {
    console.error('Error loading static data:', err);
  }
}

/**
 * Load benchmark applications for ranking
 */
async function loadApplications() {
  try {
    const resp = await fetch(`${CONFIG.baseDataUrl}tx9_tiebreak_2026.json`);
    if (resp.ok) {
      state.applications = await resp.json();
      console.log(`Loaded ${state.applications.length} benchmark applications`);
    }
  } catch (err) {
    console.error('Error loading applications:', err);
  }
}

/**
 * Build the calculator UI
 */
function buildUI() {
  const container = document.getElementById('tx-tiebreak');
  if (!container) {
    console.error('Container #tx-tiebreak not found');
    return;
  }

  container.innerHTML = `
    <div class="tx-tiebreak-calculator">
      <h2>Find Your Tie-Breaker Score</h2>
      <p style="font-size: 14px; color: #666; margin-bottom: 20px;">
        Enter a Texas site address to see where it ranks among 2026 TDHCA awards tied at the same score.
      </p>

      <!-- Address Lookup Section -->
      <div class="tx-tiebreak-section">
        <h3>Site Address</h3>
        <input
          type="text"
          id="tx-address-input"
          placeholder="Enter site address, city, or ZIP code..."
          style="width: 100%; max-width: 600px; padding: 10px; font-size: 14px; border: 1px solid #ccc; border-radius: 4px; margin-bottom: 8px;"
        >
        <button id="tx-lookup-btn" style="margin-top: 8px;">Find Site</button>
        <div id="tx-address-status" style="font-size: 12px; color: #666; margin-top: 8px;"></div>
      </div>

      <!-- Map -->
      <div id="tx-tiebreak-map" style="width: 100%; height: 400px; margin: 20px 0; border: 1px solid #ccc; border-radius: 4px;"></div>

      <!-- Feature Selection -->
      <div id="tx-features-section" style="display: none;">
        <h2>Features & Distances</h2>
        <p style="font-size: 12px; color: #666; margin-bottom: 16px;">
          Select the nearest qualifying feature, or edit the distance. Click the map to set the site boundary point for each feature.
        </p>

        <div id="tx-park-section" class="tx-feature-section" style="padding: 16px; background: #f9f9f9; border-radius: 4px; margin-bottom: 16px;">
          <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 16px;">
            <div class="feature-marker park">P</div>
            <h4 style="margin: 0; font-size: 16px;">Park</h4>
          </div>
          <select id="tx-park-select" class="feature-select" style="margin-bottom: 12px;"></select>
          <input type="number" id="tx-park-distance" placeholder="Distance (feet)" min="0" step="0.1" style="margin-bottom: 12px;">
          <label style="display: block;"><input type="checkbox" id="tx-park-disq"> Disqualified</label>
        </div>

        <div id="tx-school-section" class="tx-feature-section" style="padding: 16px; background: #f9f9f9; border-radius: 4px; margin-bottom: 16px;">
          <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 16px;">
            <div class="feature-marker school">S</div>
            <h4 style="margin: 0; font-size: 16px;">Public School (ISD)</h4>
          </div>
          <select id="tx-school-select" class="feature-select" style="margin-bottom: 12px;"></select>
          <input type="number" id="tx-school-distance" placeholder="Distance (feet)" min="0" step="0.1" style="margin-bottom: 12px;">
          <label style="display: block;"><input type="checkbox" id="tx-school-disq"> Disqualified</label>
        </div>

        <div id="tx-grocery-section" class="tx-feature-section" style="padding: 16px; background: #f9f9f9; border-radius: 4px; margin-bottom: 16px;">
          <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 16px;">
            <div class="feature-marker grocery">G</div>
            <h4 style="margin: 0; font-size: 16px;">Full-Service Grocery</h4>
          </div>
          <select id="tx-grocery-select" class="feature-select" style="margin-bottom: 12px;"></select>
          <input type="number" id="tx-grocery-distance" placeholder="Distance (feet)" min="0" step="0.1" style="margin-bottom: 12px;">
          <label style="display: block;"><input type="checkbox" id="tx-grocery-disq"> Disqualified</label>
        </div>

        <div id="tx-library-section" class="tx-feature-section" style="padding: 16px; background: #f9f9f9; border-radius: 4px; margin-bottom: 16px;">
          <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 16px;">
            <div class="feature-marker library">L</div>
            <h4 style="margin: 0; font-size: 16px;">Public Library</h4>
          </div>
          <select id="tx-library-select" class="feature-select" style="margin-bottom: 12px;"></select>
          <input type="number" id="tx-library-distance" placeholder="Distance (feet)" min="0" step="0.1" style="margin-bottom: 12px;">
          <label style="display: block;"><input type="checkbox" id="tx-library-disq"> Disqualified</label>
        </div>
      </div>

      <!-- Results -->
      <div id="tx-results-section" style="display: none;">
        <h2>Your Results</h2>

        <div style="margin-bottom: 16px;">
          <label for="tx-group-select" style="display: block; margin-bottom: 8px; font-weight: 500;">Competition Group (Region):</label>
          <select id="tx-group-select" style="width: 100%; max-width: 400px; padding: 8px; font-size: 14px; border: 1px solid #ccc; border-radius: 4px;">
            <option value="">Select your region...</option>
            <option value="region-1-rural">Region 1 - Rural</option>
            <option value="region-1-urban">Region 1 - Urban</option>
            <option value="region-2-urban">Region 2 - Urban</option>
            <option value="region-3-rural">Region 3 - Rural</option>
            <option value="region-3-urban">Region 3 - Urban</option>
            <option value="region-4-urban">Region 4 - Urban</option>
            <option value="region-6-rural">Region 6 - Rural</option>
            <option value="region-6-urban">Region 6 - Urban</option>
            <option value="region-7-urban">Region 7 - Urban</option>
            <option value="region-8-urban">Region 8 - Urban</option>
            <option value="region-9-urban">Region 9 - Urban</option>
            <option value="region-10-urban">Region 10 - Urban</option>
            <option value="region-11-urban">Region 11 - Urban</option>
            <option value="region-12-urban">Region 12 - Urban</option>
            <option value="at-risk-set-aside">At-Risk Set-Aside</option>
          </select>
        </div>

        <div class="result-panel">
          <h3>Tie-Breaker Total</h3>
          <div id="tx-total-display" style="font-size: 24px; font-weight: 600; color: #8e1166; margin: 8px 0;">—</div>
          <p id="tx-total-components" style="font-size: 12px; color: #666;"></p>
        </div>

        <div class="result-panel">
          <h3 id="tx-ranking-header">Ranking at 170 points</h3>
          <p id="tx-ranking-display" style="font-size: 14px; margin: 8px 0;">Select your region above to see rankings.</p>
          <p style="font-size: 12px; color: #666; margin-top: 12px;">
            <strong>How to use:</strong> Find your total above in the applications list below.
            If your total is within 100 feet of other applications, you're tied (same preference order).
          </p>
        </div>

        <div style="margin-top: 20px;">
          <h3>Tied Applications at ${state.expectedScore} Points in Your Region</h3>
          <table id="tx-results-table" style="width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 12px;">
            <thead>
              <tr style="background: #e5c4e0;">
                <th style="padding: 10px; text-align: left; border: 1px solid #ccc;">Application</th>
                <th style="padding: 10px; text-align: right; border: 1px solid #ccc;">Amenity Total</th>
                <th style="padding: 10px; text-align: center; border: 1px solid #ccc;">Status</th>
              </tr>
            </thead>
            <tbody id="tx-results-tbody">
              <tr><td colspan="3" style="padding: 20px; text-align: center; color: #999;">No tied applications found</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="disclaimer" style="margin-top: 24px; font-size: 12px; color: #666; padding: 12px; border-left: 2px solid #999;">
        ⓘ <strong>Estimate based on the 2026 QAP and your measurements.</strong> TDHCA measures parcel boundary to parcel boundary and makes the final determination.
        Contact TDHCA for official tie-breaker calculations. Distances are rounded for display but calculated at full precision.
      </div>
    </div>
  `;

  // Attach event listeners
  attachEventListeners();
}

/**
 * Attach event listeners to form elements
 */
function attachEventListeners() {
  document.getElementById('tx-lookup-btn').addEventListener('click', lookupAddress);
  document.getElementById('tx-address-input').addEventListener('keypress', e => {
    if (e.key === 'Enter') lookupAddress();
  });

  // Competition group selector
  const groupSelect = document.getElementById('tx-group-select');
  if (groupSelect) {
    groupSelect.addEventListener('change', (e) => {
      state.competitionGroup = e.target.value;
      calculateTiebreaker();
    });
  }

  // Distance inputs
  const features = ['park', 'school', 'grocery', 'library'];
  features.forEach(feature => {
    const distEl = document.getElementById(`tx-${feature}-distance`);
    if (distEl) {
      distEl.addEventListener('input', (e) => {
        const value = parseFloat(e.target.value);
        state.distances[feature] = isNaN(value) ? null : value;
        calculateTiebreaker();
      });
    }

    // Disqualified checkboxes
    const disqEl = document.getElementById(`tx-${feature}-disq`);
    if (disqEl) {
      disqEl.addEventListener('change', (e) => {
        state.disqualified[feature] = e.target.checked;
        calculateTiebreaker();
      });
    }
  });
}

/**
 * Geocode an address and show on map
 */
async function lookupAddress() {
  const address = document.getElementById('tx-address-input').value.trim();
  if (!address) {
    showStatus('Please enter an address', 'error');
    return;
  }

  showStatus('Looking up address...');

  try {
    // Initialize map if needed
    if (!state.map) {
      initMap();
    }

    // Initialize geocoder
    if (!state.geocoder && window.google?.maps) {
      state.geocoder = new google.maps.Geocoder();
    }

    if (state.geocoder && window.google?.maps) {
      // Use Google Geocoding API
      state.geocoder.geocode({ address: address + ', Texas' }, (results, status) => {
        // Handle various status codes
        if (status === 'OK' && results[0]) {
          const location = results[0].geometry.location;
          state.siteLatLng = { lat: location.lat(), lng: location.lng() };

          // Center map and add marker
          state.map.setCenter(location);
          state.map.setZoom(15);

          // Clear previous marker
          if (state.markers.site) state.markers.site.setMap(null);
          state.markers.site = new google.maps.Marker({
            position: location,
            map: state.map,
            title: 'Site Location',
            draggable: true
          });

          showStatus(`Found: ${results[0].formatted_address}`);
          document.getElementById('tx-features-section').style.display = 'block';
          document.getElementById('tx-results-section').style.display = 'block';

          // Load nearby features
          loadNearbyFeatures(location);
        } else if (status === 'BILLING_NOT_ENABLED' || status === 'REQUEST_DENIED') {
          // Billing not enabled - use demo mode
          showStatus(`✓ Demo mode: Showing sample data for testing. (Geocoding requires billing-enabled API key)`);
          document.getElementById('tx-features-section').style.display = 'block';
          document.getElementById('tx-results-section').style.display = 'block';
          loadDemoFeatures();
        } else {
          // Other errors
          showStatus(`Demo mode: ${address}. (Geocoding unavailable)`, 'info');
          document.getElementById('tx-features-section').style.display = 'block';
          document.getElementById('tx-results-section').style.display = 'block';
          loadDemoFeatures();
        }
      });
    } else {
      // Fallback: show UI with demo data
      showStatus(`✓ Demo mode: Showing sample data for testing. (Geocoding requires billing-enabled API key)`);
      document.getElementById('tx-features-section').style.display = 'block';
      document.getElementById('tx-results-section').style.display = 'block';
      loadDemoFeatures();
    }
  } catch (err) {
    showStatus(`Error: ${err.message}`, 'error');
  }
}

/**
 * Load demo features for testing without API key
 */
function loadDemoFeatures() {
  // Use The Eleanor (reference case) demo data
  const demoLocation = { lat: 32.64706, lng: -96.9452 };
  state.siteLatLng = demoLocation;

  const demoCandidates = {
    park: [
      { name: 'Sugarberry Park', lat: 32.64286, lng: -96.94602, distance: 1180.849 },
      { name: 'White Rock Lake Park', lat: 32.82549, lng: -96.71525, distance: 12500 },
      { name: 'Fair Park', lat: 32.77849, lng: -96.76025, distance: 15000 }
    ],
    school: [
      { name: 'Kennemer Middle School', lat: 32.647336, lng: -96.945562, distance: 150.020 },
      { name: 'William T. White High School', lat: 32.66, lng: -96.95, distance: 3000 },
      { name: 'Lakehill Preparatory School', lat: 32.72, lng: -96.87, distance: 5000 }
    ],
    grocery: [
      { name: 'Walmart Supercenter', lat: 32.64732, lng: -96.9452, distance: 94.857 },
      { name: 'Kroger', lat: 32.65, lng: -96.94, distance: 2000 },
      { name: 'Whole Foods Market', lat: 32.67, lng: -96.91, distance: 3500 }
    ],
    library: [
      { name: 'Mountain Creek Branch Library', lat: 32.65047, lng: -96.96567, distance: 6410.045 },
      { name: 'Renner Library', lat: 32.72, lng: -96.88, distance: 8000 },
      { name: 'Lakewood Library', lat: 32.82, lng: -96.72, distance: 12000 }
    ]
  };

  Object.entries(demoCandidates).forEach(([feature, candidates]) => {
    populateFeatureSelector(feature, candidates, demoLocation);
  });
}

/**
 * Initialize Google Map
 */
function initMap() {
  const mapEl = document.getElementById('tx-tiebreak-map');
  if (!mapEl) return;

  if (!window.google?.maps) {
    mapEl.innerHTML = '<p style="padding: 20px; color: #999;">Map API not loaded. Ensure API key is set and Google Maps script is loaded.</p>';
    return;
  }

  state.map = new google.maps.Map(mapEl, {
    zoom: 12,
    center: { lat: 31.7683, lng: -97.2864 }, // Center of Texas
    mapTypeControl: true,
    streetViewControl: false
  });
}

/**
 * Load nearby features (parks, schools, groceries, libraries)
 */
async function loadNearbyFeatures(location) {
  if (!window.google?.maps) return;

  if (!state.placesService && state.map) {
    state.placesService = new google.maps.places.PlacesService(state.map);
  }

  const searchRadius = 5000; // 5km search radius

  // Search for parks and groceries via Places API
  const parksPromise = new Promise((resolve) => {
    if (state.placesService) {
      state.placesService.nearbySearch(
        {
          location: location,
          radius: searchRadius,
          type: 'park'
        },
        (results, status) => {
          resolve(status === 'OK' ? results.slice(0, 3) : []);
        }
      );
    } else {
      resolve([]);
    }
  });

  const groceryPromise = new Promise((resolve) => {
    if (state.placesService) {
      state.placesService.nearbySearch(
        {
          location: location,
          radius: searchRadius,
          type: 'supermarket'
        },
        (results, status) => {
          resolve(status === 'OK' ? results.slice(0, 3) : []);
        }
      );
    } else {
      resolve([]);
    }
  });

  const [parks, groceries] = await Promise.all([parksPromise, groceryPromise]);

  // Find nearest schools and libraries from static data
  const schools = findNearestFeatures(location, state.staticData.schools, 3);
  const libraries = findNearestFeatures(location, state.staticData.libraries, 3);

  // Populate selectors
  populateFeatureSelector('park', parks, location);
  populateFeatureSelector('school', schools, location);
  populateFeatureSelector('grocery', groceries, location);
  populateFeatureSelector('library', libraries, location);
}

/**
 * Find nearest features from static data
 */
function findNearestFeatures(location, features, count) {
  if (!features.length) return [];

  const withDistance = features
    .filter(f => f.lat && f.lng) // Only features with coordinates
    .map(f => ({
      ...f,
      distance: tdhcaDistanceFeet(location.lat(), location.lng(), f.lat, f.lng)
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, count);

  return withDistance;
}

/**
 * Populate feature selector dropdown
 */
function populateFeatureSelector(feature, candidates, siteLocation) {
  const selectEl = document.getElementById(`tx-${feature}-select`);
  if (!selectEl) return;

  selectEl.innerHTML = '<option value="">Select a ' + FEATURE_NAMES[feature] + '...</option>';

  candidates.forEach((candidate, idx) => {
    const distance = candidate.distance ? formatDistance(candidate.distance) : '—';
    const option = document.createElement('option');
    option.value = JSON.stringify(candidate);
    option.textContent = `${idx + 1}. ${candidate.name || candidate.business_name || 'Unknown'} (${distance})`;
    selectEl.appendChild(option);
  });

  // Add event listener
  selectEl.addEventListener('change', (e) => {
    if (e.target.value) {
      const selected = JSON.parse(e.target.value);
      state.selectedFeatures[feature] = selected;

      // Auto-fill distance if available
      if (selected.distance) {
        const distEl = document.getElementById(`tx-${feature}-distance`);
        if (distEl) {
          distEl.value = Math.round(selected.distance * 10) / 10;
          state.distances[feature] = selected.distance;
          calculateTiebreaker();
        }
      }

      // Add marker on map
      if (state.map && selected.lat && selected.lng) {
        if (state.markers[feature]) {
          state.markers[feature].setMap(null);
        }
        state.markers[feature] = new google.maps.Marker({
          position: { lat: selected.lat, lng: selected.lng },
          map: state.map,
          title: selected.name || FEATURE_NAMES[feature],
          icon: { path: google.maps.SymbolPath.CIRCLE, scale: 8, fillColor: CONFIG.colors[feature], fillOpacity: 1, strokeColor: 'white', strokeWeight: 2 }
        });
      }
    }
  });
}

/**
 * Show status message
 */
function showStatus(message, type = 'info') {
  const el = document.getElementById('tx-address-status');
  if (el) {
    el.textContent = message;
    el.style.color = type === 'error' ? '#d32f2f' : '#666';
  }
}

/**
 * Calculate tie-breaker and update results
 */
function calculateTiebreaker() {
  const distances = [
    state.distances.park,
    state.distances.school,
    state.distances.grocery,
    state.distances.library
  ];

  // Check if all distances are filled
  if (distances.some(d => d === null)) {
    return;
  }

  // Check if competition group is selected
  if (!state.competitionGroup) {
    return;
  }

  const disqualified = [
    state.disqualified.park,
    state.disqualified.school,
    state.disqualified.grocery,
    state.disqualified.library
  ];

  const total = computeTiebreaker(distances, disqualified);

  if (total !== null) {
    updateResults(total);
  }
}

/**
 * Update results display with ranking
 */
function updateResults(total) {
  const group = state.competitionGroup;
  const score = state.expectedScore;

  // Find applications in same group and score
  const tiedApps = state.applications.filter(
    app => app.group === group && app.score === score
  );

  if (tiedApps.length === 0) {
    const rankEl = document.getElementById('tx-ranking-display');
    if (rankEl) rankEl.textContent = 'No applications found in this group at this score.';
    return;
  }

  // Sort by amenity total
  tiedApps.sort((a, b) => a.amenity_total_ft - b.amenity_total_ft);

  // Find rank and nearby apps
  let rank = 1;
  let userRank = null;
  for (let i = 0; i < tiedApps.length; i++) {
    if (isTied(total, tiedApps[i].amenity_total_ft)) {
      if (userRank === null) userRank = rank;
    } else if (tiedApps[i].amenity_total_ft > total) {
      rank++;
    }
  }

  // Display results
  const totalEl = document.getElementById('tx-total-display');
  if (totalEl) totalEl.textContent = formatDistance(total);

  const headerEl = document.getElementById('tx-ranking-header');
  if (headerEl) headerEl.textContent = `Ranking at ${score} points in ${state.competitionGroup.replace('-', ' ')}`;

  const rankEl = document.getElementById('tx-ranking-display');
  if (rankEl) {
    const tiedCount = tiedApps.filter(a => isTied(total, a.amenity_total_ft)).length;
    rankEl.textContent = `You tie with ${Math.max(0, tiedCount - 1)} other app${tiedCount === 2 ? '' : 's'}. Rank: ${userRank || rank} of ${tiedApps.length}.`;
  }

  // Update table
  const tbody = document.getElementById('tx-results-tbody');
  if (tbody) {
    tbody.innerHTML = tiedApps.map(app => {
      const isSameScore = isTied(total, app.amenity_total_ft);
      const statusClass = isSameScore ? 'tied' : (total < app.amenity_total_ft ? 'winner' : 'loser');
      return `
        <tr style="${isSameScore ? 'background: #fff9e6;' : ''}">
          <td style="padding: 10px; border: 1px solid #ccc;"><a href="/housingcount/applications/${app.slug}" style="color: #8e1166; text-decoration: none;">${app.name}</a></td>
          <td style="padding: 10px; border: 1px solid #ccc; text-align: right;">${formatDistance(app.amenity_total_ft)}</td>
          <td style="padding: 10px; border: 1px solid #ccc; text-align: center;">
            <span class="status ${statusClass}">${(app.status || '').toLowerCase() === 'awarded' ? 'Awarded' : 'Waitlist'}</span>
          </td>
        </tr>
      `;
    }).join('');
  }
}

// Auto-initialize when script loads
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCalculator);
} else {
  initCalculator();
}
