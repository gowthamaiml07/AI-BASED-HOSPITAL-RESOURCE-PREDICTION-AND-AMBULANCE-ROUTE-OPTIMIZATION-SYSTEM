// MedRush AI App Initialization
const API_URL = ""; // Relative url for single host deployments

let map;
let roadLayers = [];
let hospitalMarkers = {};
let ambulanceMarkers = {};
let incidentMarkers = {};
let activeRouteLayers = [];
let selectedHospitalName = "Central General";
let predictionChart = null;

// Global state trackers
let isTrackingMission = false;
let currentMissionId = null;

// Setup Leaflet Map
function initMap() {
    // Center of San Francisco grid
    map = L.map('map-container', {
        zoomControl: false,
        attributionControl: false
    }).setView([37.765, -122.420], 13);

    // Standard OpenStreetMap tiles
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 18
    }).addTo(map);

    // Custom Map zoom controls location
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Click map to select location
    map.on('click', function(e) {
        document.getElementById('lat-input').value = e.latlng.lat.toFixed(6);
        document.getElementById('lng-input').value = e.latlng.lng.toFixed(6);
        
        // Temporarily draw a pulsing target marker where clicked
        drawTempSOSMarker(e.latlng.lat, e.latlng.lng);
    });
}

let tempSOSMarker = null;
function drawTempSOSMarker(lat, lng) {
    if (tempSOSMarker) {
        map.removeLayer(tempSOSMarker);
    }
    const tempIcon = L.divIcon({
        className: 'temp-sos-icon',
        html: '<div class="sos-beacon" style="filter: hue-rotate(90deg);"></div>',
        iconSize: [20, 20],
        iconAnchor: [10, 10]
    });
    tempSOSMarker = L.marker([lat, lng], { icon: tempIcon }).addTo(map);
}

// Fetch and draw road traffic network
async function updateTrafficGrid() {
    try {
        const response = await fetch(`${API_URL}/api/traffic/edges`);
        const edges = await response.json();

        // Clear existing polylines
        roadLayers.forEach(layer => map.removeLayer(layer));
        roadLayers = [];

        edges.forEach(edge => {
            let color = 'var(--color-success)'; // Clear
            let weight = 4;
            let opacity = 0.55;

            if (edge.level === 'MODERATE') {
                color = 'var(--color-warning)';
                weight = 5;
                opacity = 0.7;
            } else if (edge.level === 'HEAVY') {
                color = 'var(--color-danger)';
                weight = 6;
                opacity = 0.95;
            }

            const polyline = L.polyline(edge.coords, {
                color: color,
                weight: weight,
                opacity: opacity,
                lineCap: 'round'
            }).addTo(map);
            
            roadLayers.push(polyline);
        });
    } catch (err) {
        console.error("Error updating traffic grid:", err);
    }
}

// Fetch and render hospital details
async function updateHospitals() {
    try {
        const response = await fetch(`${API_URL}/api/hospitals`);
        const hospitals = await response.json();
        
        const container = document.getElementById('hospital-status-container');
        container.innerHTML = '';

        hospitals.forEach(hosp => {
            // Determine load status
            const loadVal = hosp.predictions.icu_occupancy;
            let loadLabel = 'LOW LOAD';
            let loadClass = 'load-low';
            let markerColor = 'var(--color-success)';
            
            if (loadVal >= 85) {
                loadLabel = 'CRITICAL LOAD';
                loadClass = 'load-high';
                markerColor = 'var(--color-danger)';
            } else if (loadVal >= 60) {
                loadLabel = 'MODERATE LOAD';
                loadClass = 'load-medium';
                markerColor = 'var(--color-warning)';
            }

            // Create list card
            const item = document.createElement('div');
            item.className = `hospital-item ${selectedHospitalName === hosp.name ? 'active-item' : ''}`;
            item.style.cursor = 'pointer';
            item.innerHTML = `
                <div class="hospital-info">
                    <span class="hospital-name">${hosp.name}</span>
                    <span class="hospital-load-indicator ${loadClass}">${loadLabel}</span>
                </div>
                <div class="resource-bar-group">
                    <div class="resource-row">
                        <span class="resource-label">ICU Bed Occupancy</span>
                        <div class="resource-bar-container">
                            <div class="resource-bar ${loadVal >= 85 ? 'high' : (loadVal >= 60 ? 'medium' : 'low')}" style="width: ${hosp.actuals.icu_occupancy}%"></div>
                        </div>
                        <span class="resource-val">${hosp.actuals.icu_occupancy}%</span>
                    </div>
                    <div class="resource-row">
                        <span class="resource-label">Ventilator Occupancy</span>
                        <div class="resource-bar-container">
                            <div class="resource-bar ${hosp.actuals.ventilator_occupancy >= 85 ? 'high' : (hosp.actuals.ventilator_occupancy >= 60 ? 'medium' : 'low')}" style="width: ${hosp.actuals.ventilator_occupancy}%"></div>
                        </div>
                        <span class="resource-val">${hosp.actuals.ventilator_occupancy}%</span>
                    </div>
                    <div class="resource-row">
                        <span class="resource-label">ER Queue Patients</span>
                        <span class="resource-val" style="width:60%; text-align:left; padding-left: 20px;"><i class="fa-solid fa-users"></i> ${hosp.actuals.er_queue} patients</span>
                    </div>
                </div>
                <div class="predicted-indicator">
                    <i class="fa-solid fa-brain"></i> AI predicted ICU next hour: ${hosp.predictions.icu_occupancy}%
                </div>
            `;
            
            // Highlight list selection
            if (selectedHospitalName === hosp.name) {
                item.style.borderColor = 'var(--color-primary)';
                item.style.background = 'rgba(10, 132, 255, 0.05)';
            }

            item.addEventListener('click', () => {
                selectedHospitalName = hosp.name;
                updateHospitals();
                updateChart(hosp);
            });

            container.appendChild(item);

            // Add/Update Map Markers
            if (!hospitalMarkers[hosp.name]) {
                // Custom Leaflet marker with glowing effect
                const customIcon = L.divIcon({
                    className: 'hospital-marker-div',
                    html: `<div style="background-color: ${markerColor}; width: 14px; height: 14px; border-radius: 50%; border: 2px solid white; box-shadow: 0 0 10px ${markerColor};"></div>`,
                    iconSize: [14, 14],
                    iconAnchor: [7, 7]
                });

                hospitalMarkers[hosp.name] = L.marker([hosp.lat, hosp.lng], { icon: customIcon }).addTo(map)
                    .bindPopup(`<strong>${hosp.name}</strong><br>ICU Load: ${hosp.actuals.icu_occupancy}%<br>ER Q: ${hosp.actuals.er_queue}`);
            } else {
                // Update color
                const icon = L.divIcon({
                    className: 'hospital-marker-div',
                    html: `<div style="background-color: ${markerColor}; width: 14px; height: 14px; border-radius: 50%; border: 2px solid white; box-shadow: 0 0 10px ${markerColor};"></div>`,
                    iconSize: [14, 14],
                    iconAnchor: [7, 7]
                });
                hospitalMarkers[hosp.name].setIcon(icon);
            }
        });

        // Initially draw chart for selected hospital if not loaded
        const currentHosp = hospitals.find(h => h.name === selectedHospitalName);
        if (currentHosp && !predictionChart) {
            updateChart(currentHosp);
        }
    } catch (err) {
        console.error("Error updating hospitals:", err);
    }
}

// Fetch and sync entire simulation state
async function syncGlobalState() {
    try {
        const response = await fetch(`${API_URL}/api/state`);
        const state = await response.json();

        // Update Top metrics bar
        document.getElementById('metric-total-sos').innerText = state.analytics.total_requests;
        
        // Average response format mm:ss
        const avgSeconds = state.analytics.average_response_time_seconds;
        const mm = Math.floor(avgSeconds / 60);
        const ss = avgSeconds % 60;
        document.getElementById('metric-avg-response').innerText = `${mm}:${ss < 10 ? '0' : ''}${ss}`;
        
        document.getElementById('metric-time-saved').innerText = `${state.analytics.time_saved_percent}%`;
        
        // Environment indicators
        document.getElementById('env-temp').innerText = `${state.temperature}°C`;
        const trafficLabels = { 0.35: 'Clear', 0.5: 'Moderate', 0.7: 'Heavy' };
        let trafficLabel = 'Normal';
        if (state.traffic_index > 2.2) trafficLabel = 'Heavy Congestion';
        else if (state.traffic_index > 1.3) trafficLabel = 'Moderate Traffic';
        document.getElementById('env-traffic').innerText = trafficLabel;

        // Sync weather buttons active state
        document.querySelectorAll('.weather-btn').forEach(btn => {
            if (parseInt(btn.getAttribute('data-weather')) === state.weather) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });

        // Sync Ambulances on Map
        state.ambulances.forEach(amb => {
            const statusColor = amb.status === 'AVAILABLE' ? 'var(--color-success)' : 'var(--color-primary)';
            const ambIcon = L.divIcon({
                className: 'ambulance-icon-div',
                html: `<div style="background-color: ${statusColor}; border: 1.5px solid white; border-radius: 4px; padding: 2px; font-size: 8px; color: white; font-weight: 700; width: 34px; height: 16px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(0,0,0,0.5);">
                            <i class="fa-solid fa-truck-medical"></i> ${amb.id.split('-')[1]}
                       </div>`,
                iconSize: [34, 16],
                iconAnchor: [17, 8]
            });

            if (!ambulanceMarkers[amb.id]) {
                ambulanceMarkers[amb.id] = L.marker([amb.lat, amb.lng], { icon: ambIcon }).addTo(map)
                    .bindPopup(`<strong>${amb.id}</strong><br>Status: ${amb.status}`);
            } else {
                ambulanceMarkers[amb.id].setLatLng([amb.lat, amb.lng]);
                ambulanceMarkers[amb.id].setIcon(ambIcon);
                ambulanceMarkers[amb.id].getPopup().setContent(`<strong>${amb.id}</strong><br>Status: ${amb.status}`);
            }
        });

        // Sync active incidents and highlight active mission
        const activeIncidents = state.incidents;
        
        // Remove completed incident markers
        Object.keys(incidentMarkers).forEach(incId => {
            if (!activeIncidents.find(i => i.id === incId)) {
                map.removeLayer(incidentMarkers[incId]);
                delete incidentMarkers[incId];
            }
        });

        if (activeIncidents.length === 0) {
            document.getElementById('no-active-mission').style.display = 'flex';
            document.getElementById('active-mission-tracker').classList.add('hidden');
            
            // Clear route lines if any
            activeRouteLayers.forEach(l => map.removeLayer(l));
            activeRouteLayers = [];
            isTrackingMission = false;
        } else {
            // Pick the latest incident for tracker
            const latestInc = activeIncidents[activeIncidents.length - 1];
            isTrackingMission = true;
            currentMissionId = latestInc.id;

            document.getElementById('no-active-mission').style.display = 'none';
            const tracker = document.getElementById('active-mission-tracker');
            tracker.classList.remove('hidden');

            document.getElementById('tracker-id').innerText = latestInc.id;
            document.getElementById('tracker-status').innerText = latestInc.status;
            document.getElementById('tracker-amb').innerText = latestInc.assigned_ambulance_id;
            document.getElementById('tracker-hosp').innerText = latestInc.assigned_hospital;
            document.getElementById('tracker-saving').innerText = `${latestInc.reduction_pct.toFixed(0)}%`;

            // Display dynamic ETA / wait
            let eta = latestInc.ambulance_travel_time;
            if (latestInc.status === 'TRANSPORTING') {
                eta = latestInc.hospital_travel_time;
            }
            document.getElementById('tracker-eta').innerText = `${eta.toFixed(1)} min`;
            document.getElementById('tracker-wait').innerText = `${latestInc.hospital_wait_time.toFixed(1)} min`;

            // Draw incident beacons
            activeIncidents.forEach(inc => {
                if (!incidentMarkers[inc.id]) {
                    const incIcon = L.divIcon({
                        className: 'incident-beacon-div',
                        html: `<div class="sos-beacon"></div>`,
                        iconSize: [20, 20],
                        iconAnchor: [10, 10]
                    });
                    
                    incidentMarkers[inc.id] = L.marker([inc.lat, inc.lng], { icon: incIcon }).addTo(map)
                        .bindPopup(`<strong>Incident ${inc.id}</strong><br>Severity: ${inc.severity}<br>Status: ${inc.status}`);
                } else {
                    incidentMarkers[inc.id].getPopup().setContent(`<strong>Incident ${inc.id}</strong><br>Severity: ${inc.severity}<br>Status: ${inc.status}`);
                }
            });

            // Update route layers on map
            activeRouteLayers.forEach(l => map.removeLayer(l));
            activeRouteLayers = [];

            // Draw line from Ambulance -> Incident (dotted Cyan)
            if (latestInc.status === 'DISPATCHED') {
                const amb = state.ambulances.find(a => a.id === latestInc.assigned_ambulance_id);
                if (amb) {
                    const pathCoords = [
                        [amb.lat, amb.lng],
                        ...latestInc.ambulance_path_coords.slice(latestInc.amb_step)
                    ];
                    const routeLine = L.polyline(pathCoords, {
                        color: 'hsl(198, 95%, 50%)',
                        weight: 4,
                        dashArray: '8, 8',
                        opacity: 0.85
                    }).addTo(map);
                    activeRouteLayers.push(routeLine);
                }
            }

            // Draw line from Incident -> Hospital (solid Emerald Green)
            if (latestInc.status === 'TRANSPORTING' || latestInc.status === 'DISPATCHED') {
                const startPoint = latestInc.status === 'TRANSPORTING' ? 
                    [state.ambulances.find(a => a.id === latestInc.assigned_ambulance_id).lat, state.ambulances.find(a => a.id === latestInc.assigned_ambulance_id).lng] : 
                    [latestInc.lat, latestInc.lng];
                
                const pathCoords = [
                    startPoint,
                    ...latestInc.hospital_path_coords
                ];
                
                const routeLine = L.polyline(pathCoords, {
                    color: 'hsl(145, 75%, 45%)',
                    weight: 5,
                    opacity: 0.9
                }).addTo(map);
                activeRouteLayers.push(routeLine);
            }
        }
    } catch (err) {
        console.error("Error syncing state:", err);
    }
}

// Chart.js configuration for AI resource demand prediction
function updateChart(hospital) {
    const ctx = document.getElementById('prediction-chart').getContext('2d');
    
    // Generate simulated timeline labels: past 6 hours and future 18 hours
    const labels = [];
    const predictedData = [];
    const actualData = [];
    
    const now = new Date();
    
    for (let i = -6; i <= 18; i++) {
        const time = new Date(now.getTime() + i * 60 * 60 * 1000);
        labels.push(`${time.getHours()}:00`);
        
        // Reconstruct historic trends for the chart
        const hour = time.getHours();
        const baseOcc = hospital.predictions.icu_occupancy;
        const trend = baseOcc + 12 * Math.sin(2 * Math.PI * (hour - 2) / 24);
        
        predictedData.push(Math.round(Math.min(99, Math.max(10, trend))));
        
        // For historical hours, actual deviates slightly. For future hours, actual is empty
        if (i < 0) {
            actualData.push(Math.round(Math.min(99, Math.max(10, trend + Math.sin(i) * 3))));
        } else if (i === 0) {
            actualData.push(hospital.actuals.icu_occupancy);
        } else {
            actualData.push(null);
        }
    }

    if (predictionChart) {
        predictionChart.destroy();
    }

    predictionChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: `Predicted ICU occupancy (${hospital.name})`,
                    data: predictedData,
                    borderColor: 'hsl(198, 95%, 50%)',
                    backgroundColor: 'rgba(10, 132, 255, 0.1)',
                    borderWidth: 2,
                    fill: true,
                    tension: 0.4
                },
                {
                    label: 'Actual Occupancy',
                    data: actualData,
                    borderColor: 'hsl(145, 75%, 45%)',
                    backgroundColor: 'rgba(48, 209, 88, 0.1)',
                    borderWidth: 3,
                    pointRadius: 4,
                    fill: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    min: 0,
                    max: 100,
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: 'var(--text-secondary)' }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: 'var(--text-secondary)' }
                }
            },
            plugins: {
                legend: {
                    labels: { color: 'var(--text-primary)', font: { family: 'Outfit' } }
                }
            }
        }
    });
}

// Trigger SOS Request
async function triggerSOS() {
    const lat = parseFloat(document.getElementById('lat-input').value);
    const lng = parseFloat(document.getElementById('lng-input').value);
    const severity = document.querySelector('input[name="severity"]:checked').value;

    const sosBtn = document.getElementById('sos-btn');
    sosBtn.disabled = true;
    sosBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> DISPATCHING AMBULANCE...';

    try {
        const response = await fetch(`${API_URL}/api/sos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lat, lng, severity })
        });
        
        if (!response.ok) {
            const err = await response.json();
            throw new Error(err.detail || "Dispatch failed");
        }
        
        const incident = await response.json();
        
        // Remove temporary placement marker
        if (tempSOSMarker) {
            map.removeLayer(tempSOSMarker);
            tempSOSMarker = null;
        }

        // Trigger immediate sync
        await syncGlobalState();
        
        // Populate Routing Matrix comparison table
        const matrixBody = document.getElementById('routing-matrix-body');
        matrixBody.innerHTML = '';
        
        incident.hospital_options.forEach(opt => {
            const isSelected = opt.hospital === incident.assigned_hospital;
            const row = document.createElement('tr');
            if (isSelected) row.className = 'selected-row';
            
            row.innerHTML = `
                <td><strong>${opt.hospital}</strong></td>
                <td>${opt.distance.toFixed(2)} km</td>
                <td>${opt.travel_time.toFixed(1)} min</td>
                <td>${opt.wait_time.toFixed(1)} min</td>
                <td><strong>${opt.total_cost.toFixed(1)} min</strong></td>
                <td>
                    ${isSelected ? 
                        '<span class="badge text-success" style="background:var(--color-success-dim);border-color:var(--color-success)">OPTIMAL ASSIGN</span>' : 
                        '<span class="badge" style="color:var(--text-muted)">DIVERTED</span>'
                    }
                </td>
            `;
            matrixBody.appendChild(row);
        });

    } catch (err) {
        alert("SOS Dispatch Error: " + err.message);
    } finally {
        sosBtn.disabled = false;
        sosBtn.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> TRIGGER SOS REQUEST';
    }
}

// Setup Event Listeners
function setupListeners() {
    // SOS Dispatch Button
    document.getElementById('sos-btn').addEventListener('click', triggerSOS);

    // Severity Radio buttons styling toggle
    document.querySelectorAll('.sev-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            document.querySelectorAll('.sev-btn').forEach(b => b.classList.remove('active'));
            this.classList.add('active');
            this.querySelector('input').checked = true;
        });
    });

    // Weather Simulation Buttons
    document.querySelectorAll('.weather-btn').forEach(btn => {
        btn.addEventListener('click', async function() {
            const weather = parseInt(this.getAttribute('data-weather'));
            const temp = parseFloat(this.getAttribute('data-temp'));
            
            try {
                await fetch(`${API_URL}/api/weather/update`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ weather, temp })
                });
                syncGlobalState();
                updateHospitals();
            } catch (err) {
                console.error("Error updating weather:", err);
            }
        });
    });

    // Traffic randomize button
    document.getElementById('traffic-btn').addEventListener('click', async () => {
        const btn = document.getElementById('traffic-btn');
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Updating Traffic Grid...';
        
        try {
            await fetch(`${API_URL}/api/traffic/randomize`, { method: 'POST' });
            await updateTrafficGrid();
            await syncGlobalState();
        } catch (err) {
            console.error(err);
        } finally {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-traffic-light"></i> Randomize Traffic Congestion';
        }
    });
}

// Run app init
window.addEventListener('DOMContentLoaded', async () => {
    initMap();
    setupListeners();
    
    // Initial data fetch
    await updateTrafficGrid();
    await updateHospitals();
    await syncGlobalState();

    // Setup periodic polling loops
    setInterval(syncGlobalState, 1500);
    setInterval(updateTrafficGrid, 15000); // traffic updates less frequently
    setInterval(updateHospitals, 5000);   // hospital load shifts gradually
});
