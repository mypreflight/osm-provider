Feature: Pulling the ground detail of an airport chart
  As the Flight Tracker backend
  I want the taxiways, aprons and lights between the runway and the stands
  So that a pilot can find the way on the airport map

  Scenario: Ground sections come back beside the airport's identity
    Given OpenStreetMap holds a complete airport with ground detail
    When I request the airport "LIPZ" including "taxiways,aprons,windsocks,papis"
    Then the response status should be 200
    And Overpass should have been queried 2 times
    And Overpass should have been asked for ground detail
    And the response body should contain:
      """
      {
        "airport": {
          "icaoCode": "LIPZ",
          "name": "Venice Marco Polo",
          "source": "OpenStreetMap via Overpass",
          "readerVersion": "@any",
          "taxiways": [
            {
              "id": "way/9",
              "name": "A",
              "inUse": true,
              "oneWay": true,
              "maxWingspan": 36,
              "maxWingspanTag": "maxspan",
              "color": null,
              "path": [
                { "longitude": 12.3475, "latitude": 45.503 },
                { "longitude": 12.3505, "latitude": 45.503 }
              ]
            },
            {
              "id": "way/10",
              "name": "B",
              "inUse": false,
              "oneWay": false,
              "maxWingspan": null,
              "maxWingspanTag": null,
              "color": null,
              "path": [
                { "longitude": 12.351, "latitude": 45.503 },
                { "longitude": 12.352, "latitude": 45.503 }
              ]
            }
          ],
          "aprons": [{ "id": "way/11", "name": "Apron 1", "isDeicingPad": false, "outlines": "@any" }],
          "papis": [],
          "windsocks": [{ "id": "node/12", "coordinates": { "longitude": 12.34, "latitude": 45.4975 } }]
        }
      }
      """

  Scenario: The whole airport leaves ground detail out and costs one query
    Given OpenStreetMap holds a complete airport with ground detail
    When I request the airport "LIPZ"
    Then the response status should be 200
    And Overpass should have been queried 1 time
    And the response body should have the property "airport.runways"
    And the response body should not have the property "airport.taxiways"

  Scenario: Stand lines need no second query
    Given OpenStreetMap holds a complete airport with ground detail
    When I request the airport "LIPZ" including "standLines"
    Then the response status should be 200
    And Overpass should have been queried 1 time
