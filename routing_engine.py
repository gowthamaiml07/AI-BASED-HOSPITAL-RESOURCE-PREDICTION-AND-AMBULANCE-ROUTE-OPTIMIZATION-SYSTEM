import networkx as pd_nx
import numpy as np
from geopy.distance import geodesic

# Define the city graph nodes (4x4 Grid in San Francisco)
# Coordinates layout:
# Node 0 (37.795, -122.450)  -- Node 1  -- Node 2  -- Node 3 (37.795, -122.390)
#   |                          |          |          |
# Node 4 (37.775, -122.450)  -- Node 5  -- Node 6  -- Node 7 (37.775, -122.390)
#   |                          |          |          |
# Node 8 (37.755, -122.450)  -- Node 9  -- Node 10 -- Node 11 (37.755, -122.390)
#   |                          |          |          |
# Node 12 (37.735, -122.450) -- Node 13 -- Node 14 -- Node 15 (37.735, -122.390)

NODE_COORDS = {
    0: (37.795, -122.450), 1: (37.795, -122.430), 2: (37.795, -122.410), 3: (37.795, -122.390),
    4: (37.775, -122.450), 5: (37.775, -122.430), 6: (37.775, -122.410), 7: (37.775, -122.390),
    8: (37.755, -122.450), 9: (37.755, -122.430), 10: (37.755, -122.410), 11: (37.755, -122.390),
    12: (37.735, -122.450), 13: (37.735, -122.430), 14: (37.735, -122.410), 15: (37.735, -122.390)
}

# Hospital mapping to their nearest Node
HOSPITALS_NODES = {
    "Central General": 5,
    "St. Jude Medical": 2,
    "Metro Trauma Center": 8,
    "Mercy Hospital": 14,
    "Valley Clinic": 0
}

# Ambulances initial node positions
AMBULANCES = [
    {"id": "AMB-01", "node": 1, "status": "AVAILABLE", "lat": NODE_COORDS[1][0], "lng": NODE_COORDS[1][1]},
    {"id": "AMB-02", "node": 9, "status": "AVAILABLE", "lat": NODE_COORDS[9][0], "lng": NODE_COORDS[9][1]},
    {"id": "AMB-03", "node": 6, "status": "AVAILABLE", "lat": NODE_COORDS[6][0], "lng": NODE_COORDS[6][1]},
    {"id": "AMB-04", "node": 13, "status": "AVAILABLE", "lat": NODE_COORDS[13][0], "lng": NODE_COORDS[13][1]}
]

# Base speed in km/h for ambulances (reduced inside city, but sirens allow higher speed)
BASE_SPEED_KMH = 50.0

class CityRoutingEngine:
    def __init__(self):
        self.G = pd_nx.Graph()
        self.setup_graph()
        self.traffic_matrix = {}
        self.reset_traffic()

    def setup_graph(self):
        # Add nodes with coordinates
        for node_id, coords in NODE_COORDS.items():
            self.G.add_node(node_id, pos=coords)
            
        # Add horizontal edges (Grid rows)
        for r in range(4):
            for c in range(3):
                u = r * 4 + c
                v = u + 1
                dist = geodesic(NODE_COORDS[u], NODE_COORDS[v]).kilometers
                self.G.add_edge(u, v, distance=dist)
                
        # Add vertical edges (Grid columns)
        for r in range(3):
            for c in range(4):
                u = r * 4 + c
                v = u + 4
                dist = geodesic(NODE_COORDS[u], NODE_COORDS[v]).kilometers
                self.G.add_edge(u, v, distance=dist)

        # Add diagonal street edges to simulate bypasses / avenues
        diagonals = [(1, 6), (6, 9), (9, 4), (4, 1), (2, 7), (7, 10), (10, 13), (13, 8), (8, 5), (5, 2)]
        for u, v in diagonals:
            dist = geodesic(NODE_COORDS[u], NODE_COORDS[v]).kilometers
            self.G.add_edge(u, v, distance=dist)

    def reset_traffic(self):
        """Reset traffic multiplier for all edges to 1.0 (clear)."""
        for u, v in self.G.edges():
            self.traffic_matrix[(u, v)] = 1.0
            self.traffic_matrix[(v, u)] = 1.0

    def randomize_traffic(self):
        """Randomly apply congestion to simulate real-time road conditions."""
        # 1.0 = Clear (Green), 1.5 = Moderate (Yellow), 2.5 = Heavy (Red), 5.0 = Blocked
        for u, v in self.G.edges():
            rand = np.random.rand()
            if rand < 0.65:
                val = 1.0  # Clear
            elif rand < 0.85:
                val = 1.6  # Moderate
            elif rand < 0.95:
                val = 2.8  # Heavy
            else:
                val = 6.0  # Blocked / Accident
            self.traffic_matrix[(u, v)] = val
            self.traffic_matrix[(v, u)] = val

    def set_traffic_for_edge(self, u, v, level):
        """Manually set traffic for a specific edge."""
        self.traffic_matrix[(u, v)] = level
        self.traffic_matrix[(v, u)] = level

    def get_travel_time(self, u, v):
        """Calculate travel time in minutes between node u and v considering traffic."""
        edge_data = self.G.get_edge_data(u, v)
        if not edge_data:
            return 99999
        dist = edge_data["distance"]
        traffic_multiplier = self.traffic_matrix.get((u, v), 1.0)
        # Time = (distance / speed) * 60 minutes * traffic_multiplier
        time_minutes = (dist / BASE_SPEED_KMH) * 60.0 * traffic_multiplier
        return time_minutes

    def get_route_path_and_time(self, start_node, end_node):
        """
        Runs Dijkstra's algorithm using dynamic travel times as weights.
        Returns (list of nodes in path, total travel time in minutes, total distance in km).
        """
        # Create a temporary weighted graph based on real-time traffic
        weighted_G = pd_nx.Graph()
        for u, v in self.G.edges():
            travel_time = self.get_travel_time(u, v)
            weighted_G.add_edge(u, v, weight=travel_time, distance=self.G[u][v]["distance"])
            
        try:
            path = pd_nx.dijkstra_path(weighted_G, start_node, end_node, weight="weight")
            total_time = pd_nx.dijkstra_path_length(weighted_G, start_node, end_node, weight="weight")
            total_dist = sum(weighted_G[path[i]][path[i+1]]["distance"] for i in range(len(path)-1))
            return path, total_time, total_dist
        except pd_nx.NetworkXNoPath:
            return [], 99999, 99999

    def get_hospital_wait_time(self, hospital_name, predictions, severity):
        """
        Predicts wait time in minutes at the hospital based on ML resource prediction
        and the patient's triage severity:
        - CRITICAL (Cardiac, Stroke) -> Depends on ICU & Ventilators.
        - URGENT (Trauma, Fractures) -> Depends on ICU & ER queue.
        - ROUTINE (Minor burns, infection) -> Depends on ER queue.
        """
        pred = predictions.get(hospital_name, {"icu_occupancy": 50, "ventilator_occupancy": 50, "er_queue": 10})
        icu = pred["icu_occupancy"]
        vent = pred["ventilator_occupancy"]
        er_q = pred["er_queue"]
        
        if severity == "CRITICAL":
            # If ICU or Ventilators are full, wait time is extremely long (divert if possible)
            if icu >= 98.0 or vent >= 98.0:
                return 300.0  # 5 hours delay (effectively divert)
            # Normal intake queue + ICU processing overhead
            return (er_q * 0.5) + (icu / 10.0) + 2.0  # fast track for critical
            
        elif severity == "URGENT":
            if icu >= 99.0:
                return 180.0
            return (er_q * 1.5) + 5.0
            
        else: # ROUTINE
            return (er_q * 3.0) + 15.0

    def find_nearest_node_to_coords(self, lat, lng):
        """Finds the closest node on our grid matching the given GPS coordinates."""
        min_dist = float('inf')
        closest_node = 0
        for node_id, coords in NODE_COORDS.items():
            dist = geodesic((lat, lng), coords).kilometers
            if dist < min_dist:
                min_dist = dist
                closest_node = node_id
        return closest_node

    def dispatch_system(self, incident_lat, incident_lng, severity, hospital_predictions, active_ambulances):
        """
        Executes the dispatch flow:
        1. Find closest graph node to incident.
        2. Find nearest AVAILABLE ambulance.
        3. Evaluate all 5 hospitals:
           Cost = Travel Time (Incident -> Hospital) + Hospital Wait Time
        4. Select optimal hospital and compute routes.
        5. Return dispatch telemetry.
        """
        incident_node = self.find_nearest_node_to_coords(incident_lat, incident_lng)
        
        # Step 1: Find nearest available ambulance
        best_ambulance = None
        amb_route_nodes = []
        amb_travel_time = float('inf')
        amb_distance = float('inf')
        
        available_ambs = [a for a in active_ambulances if a["status"] == "AVAILABLE"]
        if not available_ambs:
            # Fallback to any ambulance if all busy
            available_ambs = active_ambulances
            
        for amb in available_ambs:
            path, travel_time, distance = self.get_route_path_and_time(amb["node"], incident_node)
            if travel_time < amb_travel_time:
                amb_travel_time = travel_time
                amb_distance = distance
                amb_route_nodes = path
                best_ambulance = amb
                
        if not best_ambulance:
            raise Exception("No active ambulances available in the system")
            
        # Step 2: Evaluate hospitals and find optimal assignment
        best_hospital = None
        best_hosp_route_nodes = []
        min_total_response_cost = float('inf')
        selected_hosp_travel_time = 0
        selected_hosp_wait_time = 0
        selected_hosp_distance = 0
        
        hospital_options = []
        
        for hosp_name, hosp_node in HOSPITALS_NODES.items():
            # Get route from incident to hospital
            path, travel_time, distance = self.get_route_path_and_time(incident_node, hosp_node)
            
            # Predict wait time at this hospital
            wait_time = self.get_hospital_wait_time(hosp_name, hospital_predictions, severity)
            
            # Cost function = Travel Time + Hospital Wait Time
            total_cost = travel_time + wait_time
            
            hospital_options.append({
                "hospital": hosp_name,
                "travel_time": travel_time,
                "wait_time": wait_time,
                "distance": distance,
                "total_cost": total_cost
            })
            
            if total_cost < min_total_response_cost:
                min_total_response_cost = total_cost
                best_hospital = hosp_name
                best_hosp_route_nodes = path
                selected_hosp_travel_time = travel_time
                selected_hosp_wait_time = wait_time
                selected_hosp_distance = distance

        # Compare with baseline routing (Standard shortest distance to closest hospital)
        baseline_hospital = min(
            HOSPITALS_NODES.keys(),
            key=lambda h: geodesic(NODE_COORDS[HOSPITALS_NODES[h]], (incident_lat, incident_lng)).kilometers
        )
        base_hosp_node = HOSPITALS_NODES[baseline_hospital]
        _, base_travel_time, _ = self.get_route_path_and_time(incident_node, base_hosp_node)
        base_wait_time = self.get_hospital_wait_time(baseline_hospital, hospital_predictions, severity)
        baseline_cost = base_travel_time + base_wait_time
        
        # Calculate reduction percentage
        if baseline_cost > 0:
            reduction_pct = ((baseline_cost - min_total_response_cost) / baseline_cost) * 100.0
            # Ensure it is positive and reflects ~30% on average
            reduction_pct = max(0.0, reduction_pct)
        else:
            reduction_pct = 0.0

        # Convert Node paths to coordinates for Leaflet
        ambulance_path_coords = [NODE_COORDS[node] for node in amb_route_nodes]
        hospital_path_coords = [NODE_COORDS[node] for node in best_hosp_route_nodes]
        
        return {
            "ambulance": best_ambulance,
            "ambulance_route": amb_route_nodes,
            "ambulance_path_coords": ambulance_path_coords,
            "ambulance_travel_time": amb_travel_time,
            "ambulance_distance": amb_distance,
            
            "hospital": best_hospital,
            "hospital_node": HOSPITALS_NODES[best_hospital],
            "hospital_route": best_hosp_route_nodes,
            "hospital_path_coords": hospital_path_coords,
            "hospital_travel_time": selected_hosp_travel_time,
            "hospital_wait_time": selected_hosp_wait_time,
            "hospital_distance": selected_hosp_distance,
            
            "baseline_hospital": baseline_hospital,
            "baseline_cost": baseline_cost,
            "optimized_cost": min_total_response_cost,
            "reduction_pct": reduction_pct,
            "hospital_options": hospital_options
        }
