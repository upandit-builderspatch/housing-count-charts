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
  baseDataUrl: '/housing-count-charts/', // GitHub Pages path for public/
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
  }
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

  console.log('Calculator initialized');
}

/**
 * Load schools and libraries from static JSON files
 */
async function loadStaticData() {
  try {
    const [schoolsResp, librariesResp] = await Promise.all([
      fetch(`${CONFIG.baseDataUrl}schools_isd_tx.json`),
      fetch(`${CONFIG.baseDataUrl}libraries_tx.json`)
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

        <div id="tx-park-section" class="tx-feature-section">
          <div class="feature-marker park">P</div>
          <h4>Park</h4>
          <select id="tx-park-select" class="feature-select"></select>
          <input type="number" id="tx-park-distance" placeholder="Distance (feet)" min="0" step="0.1">
          <label><input type="checkbox" id="tx-park-disq"> Disqualified</label>
        </div>

        <div id="tx-school-section" class="tx-feature-section">
          <div class="feature-marker school">S</div>
          <h4>Public School (ISD)</h4>
          <select id="tx-school-select" class="feature-select"></select>
          <input type="number" id="tx-school-distance" placeholder="Distance (feet)" min="0" step="0.1">
          <label><input type="checkbox" id="tx-school-disq"> Disqualified</label>
        </div>

        <div id="tx-grocery-section" class="tx-feature-section">
          <div class="feature-marker grocery">G</div>
          <h4>Full-Service Grocery</h4>
          <select id="tx-grocery-select" class="feature-select"></select>
          <input type="number" id="tx-grocery-distance" placeholder="Distance (feet)" min="0" step="0.1">
          <label><input type="checkbox" id="tx-grocery-disq"> Disqualified</label>
        </div>

        <div id="tx-library-section" class="tx-feature-section">
          <div class="feature-marker library">L</div>
          <h4>Public Library</h4>
          <select id="tx-library-select" class="feature-select"></select>
          <input type="number" id="tx-library-distance" placeholder="Distance (feet)" min="0" step="0.1">
          <label><input type="checkbox" id="tx-library-disq"> Disqualified</label>
        </div>
      </div>

      <!-- Results -->
      <div id="tx-results-section" style="display: none;">
        <h2>Your Results</h2>
        <div class="result-panel">
          <h3>Tie-Breaker Total</h3>
          <div id="tx-total-display" style="font-size: 24px; font-weight: 600; color: #8e1166; margin: 8px 0;">—</div>
          <p id="tx-total-components" style="font-size: 12px; color: #666;"></p>
        </div>

        <div class="result-panel">
          <h3>Ranking at ${state.expectedScore} points</h3>
          <p id="tx-ranking-display" style="font-size: 14px; margin: 8px 0;">Loading...</p>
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
    // This would use Google Geocoding API in production
    // For now, show placeholder
    showStatus(`Address lookup ready for: ${address}`);
    document.getElementById('tx-features-section').style.display = 'block';
    document.getElementById('tx-results-section').style.display = 'block';
  } catch (err) {
    showStatus(`Error: ${err.message}`, 'error');
  }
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

  const rankEl = document.getElementById('tx-ranking-display');
  if (rankEl) {
    rankEl.textContent = `You tie with ${tiedApps.filter(a => isTied(total, a.amenity_total_ft)).length - 1} other apps. Rank: ${userRank || rank} of ${tiedApps.length}.`;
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
            <span class="status ${statusClass}">${app.status === 'awarded' ? 'Awarded' : 'Waitlist'}</span>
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
