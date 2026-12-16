// BusRadar - Motor de Monitoramento e Rotas em Tempo Real v1.7
// 100% Standalone - ZERO Dependência Externa (Sem Leaflet)
(function () {
  "use strict";

  const CANOAS_CENTRO = { lat: -29.9189, lng: -51.1804 };
  const SIU_BASE = "http://mpa.siumobile.com.br:6060/siumobile-ws-v01/rest/ws";

  // Helper log function (escreve na tela, no Android e grava em Documentos/BusRadar_log.txt no PC)
  function logMsg(msg) {
    if (window.addAppLog) window.addAppLog(msg);
    if (window.AndroidBridge && window.AndroidBridge.log) {
      try {
        window.AndroidBridge.log("APP_JS", msg);
      } catch (e) {}
    } else {
      try {
        if (window.location.protocol.startsWith("http")) {
          fetch("/api/log", {
            method: "POST",
            headers: { "Content-Type": "text/plain" },
            body: msg
          }).catch(() => {});
        }
      } catch (e) {}
    }
  }

  // --- RADARMAP: MOTOR NATIVO DE MAPA SLIPPY (ZERO-DEPENDENCY) ---
  class RadarMap {
    constructor(containerId, options = {}) {
      this.container = typeof containerId === "string" ? document.getElementById(containerId) : containerId;
      if (!this.container) throw new Error("Elemento do mapa não encontrado: " + containerId);

      this.zoom = options.zoom || 15;
      this.minZoom = 11;
      this.maxZoom = 19;
      this.center = options.center || { lat: CANOAS_CENTRO.lat, lng: CANOAS_CENTRO.lng };

      this.callbacks = {
        moveend: [],
        click: []
      };

      const savedTier = parseInt(localStorage.getItem("busradar_tile_tier") || "1", 10);
      this.tileTier = isNaN(savedTier) ? 1 : Math.min(Math.max(savedTier, 1), 6);
      this.cartoApiKey = localStorage.getItem("busradar_carto_api_key") || "";
      this.customTileUrl = localStorage.getItem("busradar_custom_tile_url") || "";
      this.tilesMap = new Map();
      this.stops = [];
      this.destStops = [];
      this.centerStops = [];
      this.routeStops = [];
      this.savedStops = [];
      this.selectedStopCod = null;
      this.vehicles = [];
      this.trainStations = [];
      this.trains = [];
      this.trainTrack = [];
      this.routes = new Map();
      this.userPos = null;
      this.homePos = null;
      this.homeRadius = 0;
      this.pickerPos = null;
      this.pickerTarget = null;
      this.onStopClick = null;
      this.onCenterStopClick = null;
      this.onRouteStopClick = null;
      this.onSavedStopClick = null;
      this.onBusClick = null;
      this.onTrainStationClick = null;
      this.onTrainClick = null;
      this.onUserLocClick = null;

      // Keyed DOM Maps para retenção anti-flicker e zero piscada
      this.savedStopDoms = new Map();
      this.stopDoms = new Map();
      this.routeStopDoms = new Map();
      this.centerStopDoms = new Map();
      this.vehicleDoms = new Map();
      this.trainStationDoms = new Map();
      this.trainDoms = new Map();
      this.pinDoms = new Map();

      this.initDOM();
      this.bindEvents();
      this.render();
      logMsg("RadarMap: Motor nativo iniciado com sucesso (Sem Leaflet).");
    }

    initDOM() {
      this.container.innerHTML = "";
      this.viewport = document.createElement("div");
      this.viewport.className = "rm-viewport";

      this.world = document.createElement("div");
      this.world.className = "rm-world";

      this.tileLayer = document.createElement("div");
      this.tileLayer.className = "rm-tile-layer";

      this.svgLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      this.svgLayer.setAttribute("class", "rm-svg-layer");

      this.markersLayer = document.createElement("div");
      this.markersLayer.className = "rm-markers-layer";

      this.trainsLayer = document.createElement("div");
      this.trainsLayer.className = "rm-sublayer rm-trains-layer";

      this.stopsLayer = document.createElement("div");
      this.stopsLayer.className = "rm-sublayer rm-stops-layer";

      this.routeStopsLayer = document.createElement("div");
      this.routeStopsLayer.className = "rm-sublayer rm-route-stops-layer";

      this.centerStopsLayer = document.createElement("div");
      this.centerStopsLayer.className = "rm-sublayer rm-center-stops-layer";

      this.savedStopsLayer = document.createElement("div");
      this.savedStopsLayer.className = "rm-sublayer rm-saved-stops-layer";

      this.vehiclesLayer = document.createElement("div");
      this.vehiclesLayer.className = "rm-sublayer rm-vehicles-layer";

      this.pinsLayer = document.createElement("div");
      this.pinsLayer.className = "rm-sublayer rm-pins-layer";

      this.markersLayer.appendChild(this.trainsLayer);
      this.markersLayer.appendChild(this.stopsLayer);
      this.markersLayer.appendChild(this.routeStopsLayer);
      this.markersLayer.appendChild(this.centerStopsLayer);
      this.markersLayer.appendChild(this.savedStopsLayer);
      this.markersLayer.appendChild(this.vehiclesLayer);
      this.markersLayer.appendChild(this.pinsLayer);

      this.world.appendChild(this.tileLayer);
      this.world.appendChild(this.svgLayer);
      this.world.appendChild(this.markersLayer);
      this.viewport.appendChild(this.world);

      // Floating Zoom Controls (+ and −)
      this.zoomControls = document.createElement("div");
      this.zoomControls.className = "rm-zoom-controls";
      this.zoomControls.innerHTML = `
        <button class="rm-zoom-btn" id="rm-btn-zin" title="Aproximar">+</button>
        <button class="rm-zoom-btn" id="rm-btn-zout" title="Afastar">−</button>
      `;
      this.viewport.appendChild(this.zoomControls);
      this.container.appendChild(this.viewport);

      this.zoomControls.querySelector("#rm-btn-zin").onclick = (e) => {
        e.stopPropagation();
        this.animateZoomTo(Math.floor(this.zoom + 0.001) + 1);
      };
      this.zoomControls.querySelector("#rm-btn-zout").onclick = (e) => {
        e.stopPropagation();
        this.animateZoomTo(Math.ceil(this.zoom - 0.001) - 1);
      };
    }

    project(lat, lng, zoom = this.zoom) {
      const siny = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
      const x = 256 * (0.5 + lng / 360) * Math.pow(2, zoom);
      const y = 256 * (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * Math.pow(2, zoom);
      return { x, y };
    }

    unproject(x, y, zoom = this.zoom) {
      const scale = 256 * Math.pow(2, zoom);
      const lng = (x / scale - 0.5) * 360;
      const n = Math.PI - 2 * Math.PI * (y / scale);
      const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
      return { lat, lng };
    }

    latLngToScreen(lat, lng) {
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;
      const centerPx = this.project(this.center.lat, this.center.lng);
      const ptPx = this.project(lat, lng);
      return {
        x: ptPx.x - centerPx.x + w / 2,
        y: ptPx.y - centerPx.y + h / 2
      };
    }

    screenToLatLng(screenX, screenY) {
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;
      const centerPx = this.project(this.center.lat, this.center.lng);
      const worldX = centerPx.x + (screenX - w / 2);
      const worldY = centerPx.y + (screenY - h / 2);
      return this.unproject(worldX, worldY);
    }

    getTileUrl(x, y, z) {
      const maxTile = Math.pow(2, z);
      const normX = ((x % maxTile) + maxTile) % maxTile;
      if (y < 0 || y >= maxTile) return null;

      // OpenStreetMap 100% Livre e Comunitário com balanceamento entre subdomínios a, b, c
      const sub = ["a", "b", "c"][(normX + y) % 3];
      return `https://${sub}.tile.openstreetmap.org/${z}/${normX}/${y}.png`;
    }

    setTileTier() {
      this.clearTiles();
      this.render();
      logMsg("RadarMap: Servidor de Tiles fixado exclusivamente no OpenStreetMap.");
    }

    getTileTierName() {
      return "OpenStreetMap (100% Livre)";
    }

    getTileZoom() {
      return Math.min(Math.max(Math.floor(this.zoom + 0.35), this.minZoom), this.maxZoom);
    }

    scheduleUnderlayPrune() {
      const currentTileZ = this.getTileZoom();
      let hasCurrent = false;
      let allCurrentLoaded = true;
      let hasUnderlay = false;

      for (const img of this.tilesMap.values()) {
        if (img._z === currentTileZ) {
          hasCurrent = true;
          if (!img._loaded) allCurrentLoaded = false;
        } else {
          hasUnderlay = true;
        }
      }

      if (!hasUnderlay) return;

      if (hasCurrent && allCurrentLoaded) {
        if (this._underlayPruneTimer) {
          clearTimeout(this._underlayPruneTimer);
          this._underlayPruneTimer = null;
        }
        for (const [key, img] of this.tilesMap.entries()) {
          if (img._z !== currentTileZ) {
            if (img.parentNode) img.parentNode.removeChild(img);
            this.tilesMap.delete(key);
          }
        }
        return;
      }

      if (!this._underlayPruneTimer) {
        this._underlayPruneTimer = setTimeout(() => {
          this._underlayPruneTimer = null;
          const tz = this.getTileZoom();
          for (const [key, img] of this.tilesMap.entries()) {
            if (img._z !== tz) {
              if (img.parentNode) img.parentNode.removeChild(img);
              this.tilesMap.delete(key);
            }
          }
        }, 1200);
      }
    }

    renderTiles(skipNewTiles = false) {
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;
      const tileZ = this.getTileZoom();
      const scale = Math.pow(2, this.zoom - tileZ);
      const tileSize = 256 * scale;
      const centerPx = this.project(this.center.lat, this.center.lng, this.zoom);
      const topLeftX = centerPx.x - w / 2;
      const topLeftY = centerPx.y - h / 2;

      const buffer = 1;
      const startCol = Math.floor(topLeftX / tileSize) - buffer;
      const endCol = Math.floor((topLeftX + w) / tileSize) + buffer;
      const startRow = Math.floor(topLeftY / tileSize) - buffer;
      const endRow = Math.floor((topLeftY + h) / tileSize) + buffer;

      const neededKeys = new Set();
      const maxTile = Math.pow(2, tileZ);

      let hasLoadedUnderlay = false;
      for (const img of this.tilesMap.values()) {
        if (img._z !== tileZ && img._loaded) {
          hasLoadedUnderlay = true;
          break;
        }
      }

      if (!skipNewTiles) {
        for (let c = startCol; c <= endCol; c++) {
          for (let r = startRow; r <= endRow; r++) {
            if (r < 0 || r >= maxTile) continue;
            const normC = ((c % maxTile) + maxTile) % maxTile;
            const key = `${tileZ}_${c}_${r}`;
            neededKeys.add(key);

            let tileImg = this.tilesMap.get(key);
            if (!tileImg) {
              tileImg = document.createElement("img");
              tileImg.className = "rm-tile";
              tileImg.crossOrigin = "anonymous";
              tileImg.decoding = "async";
              tileImg._c = c;
              tileImg._normC = normC;
              tileImg._r = r;
              tileImg._z = tileZ;
              tileImg._loaded = false;
              tileImg.style.zIndex = "2";
              tileImg.style.opacity = hasLoadedUnderlay ? "0" : "1";

              tileImg.onload = () => {
                tileImg._loaded = true;
                tileImg.style.opacity = "1";
                this.scheduleUnderlayPrune();
              };

              tileImg.onerror = () => {
                if (!tileImg._retried) {
                  tileImg._retried = true;
                  const altSub = ["b", "c", "a"][tileImg._normC % 3];
                  tileImg.src = `https://${altSub}.tile.openstreetmap.org/${tileImg._z}/${tileImg._normC}/${tileImg._r}.png`;
                }
              };

              const srcUrl = this.getTileUrl(normC, r, tileZ);
              if (srcUrl) tileImg.src = srcUrl;

              this.tileLayer.appendChild(tileImg);
              this.tilesMap.set(key, tileImg);
            }
          }
        }
      }

      // Reposiciona todos os tiles (atuais e underlay suave sem piscada branca)
      for (const [key, img] of this.tilesMap.entries()) {
        if (img._z === tileZ) {
          if (!skipNewTiles && !neededKeys.has(key)) {
            if (img.parentNode) img.parentNode.removeChild(img);
            this.tilesMap.delete(key);
            continue;
          }
          const posX = img._c * tileSize - topLeftX;
          const posY = img._r * tileSize - topLeftY;
          img.style.zIndex = "2";
          img.style.transform = `translate3d(${posX.toFixed(2)}px, ${posY.toFixed(2)}px, 0) scale(${(scale + 0.005).toFixed(4)})`;
        } else {
          if (Math.abs(img._z - tileZ) > 2 || (!img._loaded && !skipNewTiles)) {
            if (img.parentNode) img.parentNode.removeChild(img);
            this.tilesMap.delete(key);
            continue;
          }
          const uScale = Math.pow(2, this.zoom - img._z);
          const uSize = 256 * uScale;
          const uPosX = img._c * uSize - topLeftX;
          const uPosY = img._r * uSize - topLeftY;
          if (uPosX + uSize < -256 || uPosX > w + 256 || uPosY + uSize < -256 || uPosY > h + 256) {
            if (img.parentNode) img.parentNode.removeChild(img);
            this.tilesMap.delete(key);
            continue;
          }
          img.style.zIndex = "1";
          img.style.opacity = "1";
          img.style.transform = `translate3d(${uPosX.toFixed(2)}px, ${uPosY.toFixed(2)}px, 0) scale(${(uScale + 0.005).toFixed(4)})`;
        }
      }

      if (!skipNewTiles) {
        this.scheduleUnderlayPrune();
      }
    }

    renderSvg() {
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;
      this.svgLayer.setAttribute("width", w);
      this.svgLayer.setAttribute("height", h);

      let svgContent = "";

      // 1. Walking radius circle around Home
      if (this.homePos && this.homeRadius > 0) {
        const pt = this.latLngToScreen(this.homePos.lat, this.homePos.lng);
        const metersPerPx = (156543.03392 * Math.cos((this.homePos.lat * Math.PI) / 180)) / Math.pow(2, this.zoom);
        const rPx = Math.max(10, Math.round(this.homeRadius / metersPerPx));
        svgContent += `<circle cx="${Math.round(pt.x)}" cy="${Math.round(pt.y)}" r="${rPx}" fill="rgba(16,185,129,0.15)" stroke="#10b981" stroke-width="2" stroke-dasharray="6,6" />`;
      }

      // 1.5 Linha Férrea Trensurb (Trilhos de trem em dois tons)
      if (this.trainTrack && this.trainTrack.length > 1) {
        let trainPointsStr = "";
        for (let i = 0; i < this.trainTrack.length; i++) {
          const p = this.trainTrack[i];
          const s = this.latLngToScreen(p.lat, p.lng);
          trainPointsStr += `${Math.round(s.x)},${Math.round(s.y)} `;
        }
        svgContent += `<polyline points="${trainPointsStr.trim()}" stroke="#0369a1" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity="0.8" />`;
        svgContent += `<polyline points="${trainPointsStr.trim()}" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="5,6" fill="none" opacity="0.95" />`;
      }

      // 2. Multi-route Polylines com Animação Marching Dashes no Sentido da Viagem
      for (const route of this.routes.values()) {
        if (!route.points || route.points.length === 0) continue;
        let pointsStr = "";
        for (let i = 0; i < route.points.length; i++) {
          const p = route.points[i];
          const s = this.latLngToScreen(p.lat, p.lng);
          pointsStr += `${Math.round(s.x)},${Math.round(s.y)} `;
        }
        pointsStr = pointsStr.trim();
        const baseColor = route.color || "#2563eb";
        const isReverse = Boolean(route.reverseFlow);
        const flowClass = isReverse ? "route-flow-reverse" : "route-flow-forward";

        // 2.1 Linha base semi-translúcida (Trilho)
        svgContent += `<polyline points="${pointsStr}" stroke="${baseColor}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity="0.45" />`;

        // 2.2 Linha animada pulsando no sentido do ônibus / viagem (Marching Dashes)
        svgContent += `<polyline class="route-animated-flow ${flowClass}" points="${pointsStr}" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="10, 12" fill="none" opacity="0.95" />`;

        // 2.3 Marcador de Origem (Verde) e Destino (Vermelho)
        const pStart = this.latLngToScreen(route.points[0].lat, route.points[0].lng);
        const pEnd = this.latLngToScreen(route.points[route.points.length - 1].lat, route.points[route.points.length - 1].lng);
        const origPt = isReverse ? pEnd : pStart;
        const destPt = isReverse ? pStart : pEnd;

        svgContent += `<circle cx="${Math.round(origPt.x)}" cy="${Math.round(origPt.y)}" r="6.5" fill="#10b981" stroke="#ffffff" stroke-width="2" />`;
        svgContent += `<circle cx="${Math.round(destPt.x)}" cy="${Math.round(destPt.y)}" r="7" fill="#ef4444" stroke="#ffffff" stroke-width="2" />`;
      }

      this.svgLayer.innerHTML = svgContent;
    }

    renderSavedStopsMarkers() {
      if (!this.savedStopsLayer) return;
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;

      const newDoms = new Map();
      // Paradas Salvas SEMPRE devem aparecer em tela (em qualquer nível de zoom)
      for (const s of (this.savedStops || [])) {
        const sLat = parseFloat(s.y !== undefined ? s.y : s.lat);
        const sLng = parseFloat(s.x !== undefined ? s.x : s.lng);
        if (isNaN(sLat) || isNaN(sLng)) continue;

        const pt = this.latLngToScreen(sLat, sLng);
        if (pt.x < -60 || pt.x > w + 60 || pt.y < -60 || pt.y > h + 60) continue;

        const key = `saved_${s.cod}`;
        let el = this.savedStopDoms.get(key);
        const shortDesc = (s.desc || s.descricao || `Parada ${s.cod}`).split("-")[0].trim().substring(0, 16);

        if (!el) {
          el = document.createElement("div");
          el.className = "rm-marker leaflet-saved-stop-icon";
          el.innerHTML = `⭐<span class="leaflet-saved-stop-tag">${shortDesc}</span>`;
          el.title = `★ Parada Salva: ${s.desc || s.cod} (Toque para ver horários)`;
          el.onclick = (e) => {
            e.stopPropagation();
            if (this.onSavedStopClick) this.onSavedStopClick(s);
            else if (this.onStopClick) this.onStopClick(s, false);
          };
          this.savedStopsLayer.appendChild(el);
        } else {
          const tag = el.querySelector(".leaflet-saved-stop-tag");
          if (tag && tag.textContent !== shortDesc) tag.textContent = shortDesc;
        }

        el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
        newDoms.set(key, el);
      }

      for (const [key, el] of this.savedStopDoms.entries()) {
        if (!newDoms.has(key)) {
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      }
      this.savedStopDoms = newDoms;
    }

    renderStopsMarkers() {
      if (!this.stopsLayer) return;
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;

      const newDoms = new Map();

      // Paradas regulares aparecem quando o usuário dá zoom de rua (zoom >= 15)
      if (this.zoom >= 15) {
        const savedCodes = new Set((this.savedStops || []).map((s) => String(s.cod)));

        // 1. Paradas de Embarque / Origem (Amarelas) - Limitado a 20 paradas
        const origList = (this.stops || []).slice(0, 20);
        for (const s of origList) {
          if (savedCodes.has(String(s.cod))) continue; // Já visível como parada salva ⭐
          const sLat = parseFloat(s.y !== undefined ? s.y : s.lat);
          const sLng = parseFloat(s.x !== undefined ? s.x : s.lng);
          if (isNaN(sLat) || isNaN(sLng)) continue;

          const pt = this.latLngToScreen(sLat, sLng);
          if (pt.x < -30 || pt.x > w + 30 || pt.y < -30 || pt.y > h + 30) continue;

          const key = `orig_${s.cod}`;
          let el = this.stopDoms.get(key);
          if (!el) {
            el = document.createElement("div");
            el.className = "rm-marker leaflet-stop-icon";
            el.title = s.desc || s.descricao || `Parada ${s.cod}`;
            el.onclick = (e) => {
              e.stopPropagation();
              if (this.onStopClick) this.onStopClick(s, false);
            };
            this.stopsLayer.appendChild(el);
          }
          el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
          newDoms.set(key, el);
        }

        // 2. Paradas de Destino (Verdes) - Limitado a 20 paradas
        const destList = (this.destStops || []).slice(0, 20);
        for (const s of destList) {
          if (savedCodes.has(String(s.cod))) continue;
          const sLat = parseFloat(s.y !== undefined ? s.y : s.lat);
          const sLng = parseFloat(s.x !== undefined ? s.x : s.lng);
          if (isNaN(sLat) || isNaN(sLng)) continue;

          const pt = this.latLngToScreen(sLat, sLng);
          if (pt.x < -30 || pt.x > w + 30 || pt.y < -30 || pt.y > h + 30) continue;

          const key = `dest_${s.cod}`;
          let el = this.stopDoms.get(key);
          if (!el) {
            el = document.createElement("div");
            el.className = "rm-marker leaflet-stop-dest-icon";
            el.title = s.desc || s.descricao || `Parada de Destino ${s.cod}`;
            el.onclick = (e) => {
              e.stopPropagation();
              if (this.onStopClick) this.onStopClick(s, true);
            };
            this.stopsLayer.appendChild(el);
          }
          el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
          newDoms.set(key, el);
        }
      }

      for (const [key, el] of this.stopDoms.entries()) {
        if (!newDoms.has(key)) {
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      }
      this.stopDoms = newDoms;
    }

    renderRouteStopsMarkers() {
      if (!this.routeStopsLayer) return;
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;

      const newDoms = new Map();

      // Exibe os pontos exatos de parada da linha apenas ao dar zoom (zoom >= 15)
      if (this.zoom >= 15) {
        for (const s of (this.routeStops || [])) {
          const sLat = parseFloat(s.lat !== undefined ? s.lat : s.y);
          const sLng = parseFloat(s.lng !== undefined ? s.lng : s.x);
          if (isNaN(sLat) || isNaN(sLng)) continue;

          const pt = this.latLngToScreen(sLat, sLng);
          if (pt.x < -60 || pt.x > w + 60 || pt.y < -60 || pt.y > h + 60) continue;

          const key = `route_${s.cod || `${sLat}_${sLng}`}`;
          let el = this.routeStopDoms.get(key);
          const stopColor = s.routeColor || "#2563eb";

          if (!el) {
            el = document.createElement("div");
            el.className = "rm-marker rm-route-stop-marker";
            el.innerHTML = `<div class="rm-route-stop-dot" style="background:${stopColor};"></div>`;
            el.title = `${s.desc || `Parada ${s.cod}`} • Toque para ver detalhes`;
            el.onclick = (e) => {
              e.stopPropagation();
              if (this.onRouteStopClick) this.onRouteStopClick(s);
            };
            this.routeStopsLayer.appendChild(el);
          } else {
            const dot = el.querySelector(".rm-route-stop-dot");
            if (dot && dot.style.background !== stopColor) dot.style.background = stopColor;
          }

          el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
          newDoms.set(key, el);
        }
      }

      for (const [key, el] of this.routeStopDoms.entries()) {
        if (!newDoms.has(key)) {
          if (el.parentNode) el.parentNode.removeChild(el);
          this.routeStopDoms.delete(key);
        }
      }
      this.routeStopDoms = newDoms;
    }

    renderCenterStopsMarkers() {
      if (!this.centerStopsLayer) return;
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;

      const newDoms = new Map();

      // Marca até 10 paradas próximas ao centro da tela como pontos laranjas limpos (zoom >= 15)
      if (this.zoom >= 15) {
        const savedCodes = new Set((this.savedStops || []).map((ss) => String(ss.cod)));
        const destCodes = new Set((this.destStops || []).map((ds) => String(ds.cod)));
        const origCodes = new Set((this.stops || []).map((os) => String(os.cod)));

        const ranked = [];
        for (const s of (this.centerStops || [])) {
          const codStr = String(s.cod);
          if (savedCodes.has(codStr) || destCodes.has(codStr) || origCodes.has(codStr)) continue;
          const sLat = parseFloat(s.y !== undefined ? s.y : s.lat);
          const sLng = parseFloat(s.x !== undefined ? s.x : s.lng);
          if (isNaN(sLat) || isNaN(sLng)) continue;
          const dCenter = Math.hypot(sLat - this.center.lat, sLng - this.center.lng);
          ranked.push({ s, sLat, sLng, dCenter });
        }
        ranked.sort((a, b) => a.dCenter - b.dCenter);

        const hasRouteFocus = Boolean(this.selectedBusId) || Boolean(this.selectedLineCode) || (this.routes && this.routes.size > 0);

        for (const item of ranked.slice(0, 10)) {
          const { s, sLat, sLng } = item;
          const pt = this.latLngToScreen(sLat, sLng);
          if (pt.x < -40 || pt.x > w + 40 || pt.y < -40 || pt.y > h + 40) continue;

          const key = `center_${s.cod}`;
          const isSel = this.selectedStopCod && String(this.selectedStopCod) === String(s.cod);
          const isDimmed = hasRouteFocus && !isSel;
          const stateCls = (isSel ? " selected" : "") + (isDimmed ? " leaflet-center-stop-dimmed" : "");
          const scaleStr = isDimmed ? " scale(0.76)" : "";
          let el = this.centerStopDoms.get(key);

          if (!el) {
            el = document.createElement("div");
            el.className = "rm-marker leaflet-center-stop-icon" + stateCls;
            el._stop = s;
            el.title = `Parada ${s.descricao || s.desc || s.cod}`;
            el.onclick = (e) => {
              e.stopPropagation();
              const targetStop = el._stop;
              if (!targetStop) return;
              if (this.onCenterStopClick) {
                this.onCenterStopClick(targetStop);
              } else if (this.onStopClick) {
                this.onStopClick(targetStop, false);
              }
            };
            this.centerStopsLayer.appendChild(el);
          } else {
            el._stop = s;
            el.className = "rm-marker leaflet-center-stop-icon" + stateCls;
          }

          el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)${scaleStr}`;
          newDoms.set(key, el);
        }
      }

      for (const [key, el] of this.centerStopDoms.entries()) {
        if (!newDoms.has(key)) {
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      }
      this.centerStopDoms = newDoms;
    }

    renderTrainsMarkers() {
      if (!this.trainsLayer) return;
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;

      const newStationDoms = new Map();
      const newTrainDoms = new Map();

      const enabled = !(typeof window.isTrensurbEnabled === "function" && !window.isTrensurbEnabled());

      if (enabled) {
        // Estações Trensurb
        for (const st of this.trainStations) {
          const pt = this.latLngToScreen(st.lat, st.lng);
          if (pt.x < -50 || pt.x > w + 50 || pt.y < -50 || pt.y > h + 50) continue;

          const key = `station_${st.name}`;
          let el = this.trainStationDoms.get(key);
          if (!el) {
            el = document.createElement("div");
            el.className = `rm-marker leaflet-train-station-icon ${st.vip ? "vip" : ""}`;
            el.innerHTML = `🚈<span class="leaflet-station-tag">${st.name}</span>`;
            el.title = `Estação ${st.name} (Trensurb)`;
            el.onclick = (e) => {
              e.stopPropagation();
              if (this.onTrainStationClick) this.onTrainStationClick(st);
            };
            this.trainsLayer.appendChild(el);
          }
          el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
          newStationDoms.set(key, el);
        }

        // Trens Trensurb
        for (const tr of this.trains) {
          if (!tr.lat || !tr.lng) continue;
          const pt = this.latLngToScreen(tr.lat, tr.lng);
          if (pt.x < -60 || pt.x > w + 60 || pt.y < -60 || pt.y > h + 60) continue;

          const key = `train_${tr.trainId || tr.shortName}`;
          let el = this.trainDoms.get(key);
          const dirClass = tr.isNorth ? "dir-north" : "dir-south";
          const modelClass = tr.isNewModel ? "train-new" : "train-classic";
          const iconEmoji = tr.isNewModel ? "🚆" : "🚈";
          const dirArrow = tr.isNorth ? "↑" : "↓";
          const glassBadge = tr.isNewModel
            ? `<span class="train-glass-tag glass-yellow" title="Série 200: Vidros Amarelos UV (Ar Condicionado)">❄️ AR</span>`
            : `<span class="train-glass-tag glass-white" title="Série 100: Vidros Brancos (Ventilação)">💨 S100</span>`;

          if (!el) {
            el = document.createElement("div");
            el.className = `rm-marker leaflet-train-icon ${dirClass} ${modelClass}`;
            el.innerHTML = `${glassBadge}${iconEmoji}<span class="leaflet-train-tag ${dirClass}">${dirArrow} ${tr.shortName || tr.trainId}</span>`;
            el.onclick = (e) => {
              e.stopPropagation();
              if (this.onTrainClick) this.onTrainClick(tr);
            };
            this.trainsLayer.appendChild(el);
          } else {
            el.className = `rm-marker leaflet-train-icon ${dirClass} ${modelClass}`;
            el.innerHTML = `${glassBadge}${iconEmoji}<span class="leaflet-train-tag ${dirClass}">${dirArrow} ${tr.shortName || tr.trainId}</span>`;
          }
          el.title = `${tr.trainId || "Trem"} • ${tr.isNewModel ? "Série 200 (Ar Condicionado)" : "Série 100 (Clássico)"} • ${tr.direction || ""}`;
          el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
          newTrainDoms.set(key, el);
        }
      }

      for (const [key, el] of this.trainStationDoms.entries()) {
        if (!newStationDoms.has(key)) {
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      }
      this.trainStationDoms = newStationDoms;

      for (const [key, el] of this.trainDoms.entries()) {
        if (!newTrainDoms.has(key)) {
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      }
      this.trainDoms = newTrainDoms;
    }

    renderVehiclesMarkers() {
      if (!this.vehiclesLayer) return;
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;

      const newDoms = new Map();
      const allVeics = this.vehicles || [];

      // 1. Separa ônibus salvos/rastreados (sempre exibidos em tela) de ônibus genéricos
      const savedOrTracked = [];
      const generic = [];

      for (const v of allVeics) {
        const vLat = parseFloat(v.lat);
        const vLng = parseFloat(v.long !== undefined ? v.long : v.lng);
        if (isNaN(vLat) || isNaN(vLng)) continue;

        const isSavedOrTracked = Boolean(
          v.isSaved ||
          v._isTracked ||
          this.routes.has(parseInt(v.codIti, 10)) ||
          this.routes.has(v.codIti)
        );

        if (isSavedOrTracked) {
          savedOrTracked.push(v);
        } else {
          const dCenter = Math.hypot(vLat - this.center.lat, vLng - this.center.lng);
          generic.push({ v, dCenter });
        }
      }

      // 2. Escala a densidade de ônibus genéricos conforme o nível de zoom
      // Quanto mais aberto o zoom, menos ônibus; conforme aproxima, vai aumentando
      let maxGenericAllowed = 0;
      if (this.zoom >= 17) maxGenericAllowed = 35;
      else if (this.zoom === 16) maxGenericAllowed = 20;
      else if (this.zoom === 15) maxGenericAllowed = 10;
      else if (this.zoom === 14) maxGenericAllowed = 4;
      else maxGenericAllowed = 0; // zoom < 14: foco absoluto em ônibus salvos/traçados

      generic.sort((a, b) => a.dCenter - b.dCenter);
      const chosenGeneric = generic.slice(0, maxGenericAllowed).map((item) => item.v);
      const veicsToRender = [...savedOrTracked, ...chosenGeneric];

      for (const v of veicsToRender) {
        const vLat = parseFloat(v.lat);
        const vLng = parseFloat(v.long !== undefined ? v.long : v.lng);
        const pt = this.latLngToScreen(vLat, vLng);
        if (pt.x < -60 || pt.x > w + 60 || pt.y < -60 || pt.y > h + 60) continue;

        const id = v.numVeicGestor || v.veiculo || v.prefixo || `${vLat}_${vLng}`;
        const lineCode = (v.descricao || v.sgLin || v.lineCode || "").substring(0, 5);
        const heading = (v.heading !== undefined && v.heading !== null) ? v.heading : null;
        const arrowSvg = heading !== null 
          ? `<svg class="leaflet-bus-arrow" viewBox="0 0 24 24" width="13" height="13" style="transform: rotate(${heading}deg);"><path fill="#38bdf8" d="M12 2L4 20l8-4 8 4z"/></svg>`
          : "";

        // Destaque do Ônibus/Linha Selecionado e Discrição dos Demais Ônibus
        const hasFocus = Boolean(this.selectedBusId) || this.routes.size > 0;
        const isSelectedBus = Boolean(this.selectedBusId && (id === this.selectedBusId || v.numVeicGestor === this.selectedBusId));
        const isTrackedLine = this.routes.has(parseInt(v.codIti, 10)) || this.routes.has(v.codIti) || (this.selectedLineCode && String(v.descricao || v.sgLin || '').toUpperCase().includes(String(this.selectedLineCode).toUpperCase()));

        let stateClass = "";
        let scaleTransform = "";
        if (hasFocus) {
          if (isSelectedBus) {
            stateClass = " leaflet-bus-selected";
            scaleTransform = " scale(1.24)";
          } else if (isTrackedLine) {
            stateClass = " leaflet-bus-focused";
            scaleTransform = " scale(1.06)";
          } else {
            stateClass = " leaflet-bus-dimmed";
            scaleTransform = " scale(0.82)";
          }
        }

        let el = this.vehicleDoms.get(id);
        if (!el) {
          el = document.createElement("div");
          el.className = "rm-marker leaflet-bus-icon" + stateClass;
          el.innerHTML = `${arrowSvg}🚌${lineCode ? `<span class="leaflet-bus-tag">${lineCode}</span>` : ""}`;
          el._vehicle = v;
          el.onclick = (e) => {
            e.stopPropagation();
            const target = el._vehicle;
            if (this.onBusClick && target) this.onBusClick(target, target.codIti);
          };
          this.vehiclesLayer.appendChild(el);
        } else {
          el._vehicle = v;
          el.className = "rm-marker leaflet-bus-icon" + stateClass;
          const tag = el.querySelector(".leaflet-bus-tag");
          if (tag && lineCode && tag.textContent !== lineCode) {
            tag.textContent = lineCode;
          }
          const arrow = el.querySelector(".leaflet-bus-arrow");
          if (heading !== null) {
            if (arrow) {
              arrow.style.transform = `rotate(${heading}deg)`;
            } else {
              el.insertAdjacentHTML("afterbegin", arrowSvg);
            }
          } else if (arrow) {
            arrow.remove();
          }
        }

        // Suave reposicionamento sem destruir o nó (Zero piscada, sempre em tela)
        el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)${scaleTransform}`;
        el.title = `Ônibus ${v.numVeicGestor || v.veiculo || ""} • Linha ${v.sgLin || v.descricao || ""}${heading !== null ? ` • Sentido: ${heading}°` : ""}`;
        newDoms.set(id, el);
      }

      // Remove apenas nós que saíram da lista ativa
      for (const [id, el] of this.vehicleDoms.entries()) {
        if (!newDoms.has(id)) {
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      }
      this.vehicleDoms = newDoms;
    }

    renderPinsMarkers() {
      if (!this.pinsLayer) return;
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;

      const newPinDoms = new Map();

      // Marcador do Usuário (GPS 📍)
      if (this.userPos) {
        const pt = this.latLngToScreen(this.userPos.lat, this.userPos.lng);
        const key = "pin_user";
        let el = this.pinDoms.get(key);
        if (!el) {
          el = document.createElement("div");
          el.className = "rm-marker leaflet-user-icon";
          el.innerHTML = "📍";
          el.title = "Minha Localização (Toque para centralizar)";
          el.onclick = (e) => {
            e.stopPropagation();
            this.setView(this.userPos.lat, this.userPos.lng, 16);
            if (this.onUserLocClick) this.onUserLocClick();
          };
          this.pinsLayer.appendChild(el);
        }
        el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
        newPinDoms.set(key, el);
      }

      // Marcador de Casa (Destino 🏠)
      if (this.homePos) {
        const pt = this.latLngToScreen(this.homePos.lat, this.homePos.lng);
        const key = "pin_home";
        let el = this.pinDoms.get(key);
        if (!el) {
          el = document.createElement("div");
          el.className = "rm-marker leaflet-home-icon";
          el.innerHTML = "🏠";
          el.title = "Minha Casa (Toque para centralizar)";
          el.onclick = (e) => {
            e.stopPropagation();
            this.setView(this.homePos.lat, this.homePos.lng, 16);
          };
          this.pinsLayer.appendChild(el);
        }
        el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
        newPinDoms.set(key, el);
      }

      // Marcador do Picker
      if (this.pickerPos) {
        const pt = this.latLngToScreen(this.pickerPos.lat, this.pickerPos.lng);
        const isHome = this.pickerTarget === "dest";
        const key = "pin_picker";
        let el = this.pinDoms.get(key);
        if (!el) {
          el = document.createElement("div");
          el.className = `rm-marker leaflet-picker-drag ${isHome ? "leaflet-home-icon" : "leaflet-user-icon"}`;
          el.innerHTML = isHome ? "🏠" : "📍";
          this.pinsLayer.appendChild(el);
        } else {
          el.className = `rm-marker leaflet-picker-drag ${isHome ? "leaflet-home-icon" : "leaflet-user-icon"}`;
          el.innerHTML = isHome ? "🏠" : "📍";
        }
        el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0) translate(-50%, -50%)`;
        newPinDoms.set(key, el);
      }

      for (const [key, el] of this.pinDoms.entries()) {
        if (!newPinDoms.has(key)) {
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      }
      this.pinDoms = newPinDoms;
    }

    renderMarkers() {
      this.renderSavedStopsMarkers();
      this.renderRouteStopsMarkers();
      this.renderStopsMarkers();
      this.renderCenterStopsMarkers();
      this.renderTrainsMarkers();
      this.renderVehiclesMarkers();
      this.renderPinsMarkers();
    }

    setTrainStations(stations, onClick) {
      this.trainStations = stations || [];
      if (onClick) this.onTrainStationClick = onClick;
      this.renderTrainsMarkers();
    }

    setTrains(trains, onClick) {
      this.trains = trains || [];
      if (onClick) this.onTrainClick = onClick;
      this.renderTrainsMarkers();
    }

    setTrainTrack(points) {
      this.trainTrack = points || [];
      this.renderSvg();
    }

    setCenterStops(stops, onClick) {
      this.centerStops = stops || [];
      if (onClick) this.onCenterStopClick = onClick;
      this.renderCenterStopsMarkers();
    }

    setSelectedStop(cod = null) {
      this.selectedStopCod = cod || null;
      this.renderCenterStopsMarkers();
    }

    render(skipNewTiles = false) {
      this.renderTiles(skipNewTiles);
      this.renderSvg();
      this.renderMarkers();
    }

    zoomAroundPoint(targetZoom, screenX, screenY, skipNewTiles = false) {
      const clamped = Math.round(Math.min(Math.max(targetZoom, this.minZoom), this.maxZoom) * 1000) / 1000;
      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;
      const ax = screenX !== null && screenX !== undefined ? screenX : w / 2;
      const ay = screenY !== null && screenY !== undefined ? screenY : h / 2;

      const anchorGeo = this.screenToLatLng(ax, ay);
      this.zoom = clamped;
      const anchorWorld = this.project(anchorGeo.lat, anchorGeo.lng, this.zoom);
      this.center = this.unproject(anchorWorld.x - (ax - w / 2), anchorWorld.y - (ay - h / 2), this.zoom);
      this.render(skipNewTiles);
    }

    animateZoomTo(targetZoom, screenX = null, screenY = null, duration = 180) {
      if (this._zoomAnimRaf) {
        cancelAnimationFrame(this._zoomAnimRaf);
        this._zoomAnimRaf = null;
      }
      const clampedTarget = Math.min(Math.max(targetZoom, this.minZoom), this.maxZoom);
      const startZoom = this.zoom;
      if (Math.abs(clampedTarget - startZoom) < 0.005) return;

      const w = this.container.clientWidth || window.innerWidth || 360;
      const h = this.container.clientHeight || (window.innerHeight / 2) || 400;
      const ax = screenX !== null && screenX !== undefined ? screenX : w / 2;
      const ay = screenY !== null && screenY !== undefined ? screenY : h / 2;
      const anchorGeo = this.screenToLatLng(ax, ay);
      const startTime = performance.now();

      const step = (now) => {
        const t = Math.min(1, (now - startTime) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        this.zoom = Math.round((startZoom + (clampedTarget - startZoom) * eased) * 1000) / 1000;
        const anchorWorld = this.project(anchorGeo.lat, anchorGeo.lng, this.zoom);
        this.center = this.unproject(anchorWorld.x - (ax - w / 2), anchorWorld.y - (ay - h / 2), this.zoom);
        this.render(t < 1);

        if (t < 1) {
          this._zoomAnimRaf = requestAnimationFrame(step);
        } else {
          this._zoomAnimRaf = null;
          this.trigger("moveend", this.center);
        }
      };
      this._zoomAnimRaf = requestAnimationFrame(step);
    }

    bindEvents() {
      let isDown = false;
      let startX = 0;
      let startY = 0;
      let diffX = 0;
      let diffY = 0;
      let hasDragged = false;
      let rafPending = false;

      // Estado do gesto de pinça contínuo (zoom + pan simultâneo ancorado nos dedos)
      let isPinching = false;
      let pinchStartDist = 0;
      let pinchStartZoom = this.zoom;
      let pinchAnchorGeo = null;
      let pinchLatestDist = 0;
      let pinchLatestMidX = 0;
      let pinchLatestMidY = 0;
      let pinchRafPending = false;
      let pinchCooldownUntil = 0;

      // Double-tap zoom (mobile)
      let lastTapTime = 0;
      let lastTapX = 0;
      let lastTapY = 0;

      const commitActivePan = () => {
        if (isDown && hasDragged) {
          this.world.style.transform = "translate3d(0, 0, 0)";
          const w = this.container.clientWidth || 360;
          const h = this.container.clientHeight || 400;
          this.center = this.screenToLatLng(w / 2 - diffX, h / 2 - diffY);
          diffX = 0;
          diffY = 0;
        }
        isDown = false;
      };

      const onStart = (clientX, clientY) => {
        if (this._zoomAnimRaf) {
          cancelAnimationFrame(this._zoomAnimRaf);
          this._zoomAnimRaf = null;
        }
        isDown = true;
        hasDragged = false;
        startX = clientX;
        startY = clientY;
        diffX = 0;
        diffY = 0;
      };

      const onMove = (clientX, clientY) => {
        if (!isDown) return;
        diffX = clientX - startX;
        diffY = clientY - startY;

        if (!rafPending) {
          rafPending = true;
          requestAnimationFrame(() => {
            rafPending = false;
            if (isDown && (Math.abs(diffX) > 6 || Math.abs(diffY) > 6)) {
              hasDragged = true;
              this.world.style.transform = `translate3d(${diffX}px, ${diffY}px, 0)`;
            }
          });
        }
      };

      const onEnd = () => {
        if (!isDown) return;
        isDown = false;

        if (hasDragged) {
          this.world.style.transform = "translate3d(0, 0, 0)";
          const w = this.container.clientWidth || 360;
          const h = this.container.clientHeight || 400;
          this.center = this.screenToLatLng(w / 2 - diffX, h / 2 - diffY);
          this.render(false);
          this.trigger("moveend", this.center);
        }
      };

      // Mouse events
      this.viewport.addEventListener("mousedown", (e) => {
        if (e.target && e.target.closest && e.target.closest(".rm-zoom-controls")) return;
        onStart(e.clientX, e.clientY);
      });
      window.addEventListener("mousemove", (e) => {
        onMove(e.clientX, e.clientY);
      });
      window.addEventListener("mouseup", () => {
        onEnd();
      });

      // Touch events (Single finger pan, Double-tap zoom & 60fps Continuous Pinch zoom)
      this.viewport.addEventListener(
        "touchstart",
        (e) => {
          if (e.target && e.target.closest && e.target.closest(".rm-zoom-controls")) return;
          if (e.touches.length === 1 && Date.now() >= pinchCooldownUntil) {
            onStart(e.touches[0].clientX, e.touches[0].clientY);
          } else if (e.touches.length === 2) {
            if (this._zoomAnimRaf) {
              cancelAnimationFrame(this._zoomAnimRaf);
              this._zoomAnimRaf = null;
            }
            commitActivePan();
            hasDragged = true;
            isPinching = true;

            const rect = this.viewport.getBoundingClientRect();
            const t0 = e.touches[0];
            const t1 = e.touches[1];
            pinchStartDist = Math.max(10, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY));
            pinchStartZoom = this.zoom;
            const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
            const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
            pinchAnchorGeo = this.screenToLatLng(midX, midY);
            pinchLatestDist = pinchStartDist;
            pinchLatestMidX = midX;
            pinchLatestMidY = midY;
          }
        },
        { passive: true }
      );

      this.viewport.addEventListener(
        "touchmove",
        (e) => {
          if (isPinching && e.touches.length === 2 && pinchAnchorGeo) {
            e.preventDefault();
            const rect = this.viewport.getBoundingClientRect();
            const t0 = e.touches[0];
            const t1 = e.touches[1];
            pinchLatestDist = Math.max(10, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY));
            pinchLatestMidX = (t0.clientX + t1.clientX) / 2 - rect.left;
            pinchLatestMidY = (t0.clientY + t1.clientY) / 2 - rect.top;

            if (!pinchRafPending) {
              pinchRafPending = true;
              requestAnimationFrame(() => {
                pinchRafPending = false;
                if (!isPinching || !pinchAnchorGeo) return;
                const ratio = pinchLatestDist / pinchStartDist;
                const nextZoom = Math.min(Math.max(pinchStartZoom + Math.log2(ratio), this.minZoom), this.maxZoom);
                this.zoom = Math.round(nextZoom * 1000) / 1000;
                const w = this.container.clientWidth || window.innerWidth || 360;
                const h = this.container.clientHeight || (window.innerHeight / 2) || 400;
                const anchorWorld = this.project(pinchAnchorGeo.lat, pinchAnchorGeo.lng, this.zoom);
                this.center = this.unproject(
                  anchorWorld.x - (pinchLatestMidX - w / 2),
                  anchorWorld.y - (pinchLatestMidY - h / 2),
                  this.zoom
                );
                this.render(true);
              });
            }
          } else if (e.touches.length === 1 && !isPinching && Date.now() >= pinchCooldownUntil) {
            onMove(e.touches[0].clientX, e.touches[0].clientY);
          }
        },
        { passive: false }
      );

      const finishTouch = (e) => {
        if (isPinching) {
          if (e.touches.length < 2) {
            isPinching = false;
            pinchAnchorGeo = null;
            pinchCooldownUntil = Date.now() + 140;
            this.render(false);
            this.trigger("moveend", this.center);
          }
          return;
        }
        if (e.touches.length === 0) {
          const wasTap = isDown && !hasDragged;
          onEnd();
          if (wasTap && e.changedTouches && e.changedTouches.length === 1) {
            const target = e.target;
            if (target && target.closest && target.closest(".rm-marker, .rm-zoom-controls")) {
              lastTapTime = 0;
              return;
            }
            const t = e.changedTouches[0];
            const now = Date.now();
            const dist = Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY);
            if (now - lastTapTime < 290 && dist < 38) {
              const rect = this.viewport.getBoundingClientRect();
              this.animateZoomTo(this.zoom + 1, t.clientX - rect.left, t.clientY - rect.top);
              lastTapTime = 0;
            } else {
              lastTapTime = now;
              lastTapX = t.clientX;
              lastTapY = t.clientY;
            }
          }
        }
      };

      this.viewport.addEventListener("touchend", finishTouch);
      this.viewport.addEventListener("touchcancel", finishTouch);

      // Double-click zoom on desktop
      this.viewport.addEventListener("dblclick", (e) => {
        if (e.target && e.target.closest && e.target.closest(".rm-marker, .rm-zoom-controls")) return;
        e.preventDefault();
        const rect = this.viewport.getBoundingClientRect();
        this.animateZoomTo(this.zoom + 1, e.clientX - rect.left, e.clientY - rect.top);
      });

      // Map Click (for location picker)
      this.viewport.addEventListener("click", (e) => {
        if (!hasDragged) {
          const rect = this.viewport.getBoundingClientRect();
          const clickX = e.clientX - rect.left;
          const clickY = e.clientY - rect.top;
          const latLng = this.screenToLatLng(clickX, clickY);
          this.trigger("click", latLng);
        }
      });

      // Mouse Wheel Zoom ancorado no ponteiro do mouse
      let wheelMoveendTimer = null;
      this.viewport.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          if (this._zoomAnimRaf) {
            cancelAnimationFrame(this._zoomAnimRaf);
            this._zoomAnimRaf = null;
          }
          const rect = this.viewport.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const step = -Math.sign(e.deltaY) * Math.min(0.65, Math.max(0.28, Math.abs(e.deltaY) / 220));
          this.zoomAroundPoint(this.zoom + step, mx, my, false);

          if (wheelMoveendTimer) clearTimeout(wheelMoveendTimer);
          wheelMoveendTimer = setTimeout(() => {
            wheelMoveendTimer = null;
            this.trigger("moveend", this.center);
          }, 220);
        },
        { passive: false }
      );
    }

    clearTiles() {
      this.tileLayer.innerHTML = "";
      this.tilesMap.clear();
    }

    setView(lat, lng, zoom = this.zoom) {
      this.center = { lat, lng };
      if (zoom !== this.zoom) {
        this.zoom = Math.min(Math.max(zoom, this.minZoom), this.maxZoom);
      }
      this.render();
      this.trigger("moveend", this.center);
    }

    setZoom(newZoom) {
      const targetZoom = Math.min(Math.max(newZoom, this.minZoom), this.maxZoom);
      if (targetZoom !== this.zoom) {
        this.zoom = targetZoom;
        this.render();
        this.trigger("moveend", this.center);
      }
    }

    getZoom() {
      return this.zoom;
    }

    getCenter() {
      return { ...this.center };
    }

    fitBounds(points, padding = 40) {
      if (!points || points.length === 0) return;
      let minLat = 90,
        maxLat = -90,
        minLng = 180,
        maxLng = -180;
      for (const p of points) {
        const lat = p.lat !== undefined ? p.lat : p[0];
        const lng = p.lng !== undefined ? p.lng : p[1];
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }

      this.center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
      const w = (this.container.clientWidth || 360) - padding * 2;
      const h = (this.container.clientHeight || 400) - padding * 2;

      for (let z = this.maxZoom; z >= this.minZoom; z--) {
        const p1 = this.project(minLat, minLng, z);
        const p2 = this.project(maxLat, maxLng, z);
        if (Math.abs(p2.x - p1.x) <= w && Math.abs(p2.y - p1.y) <= h) {
          this.zoom = z;
          break;
        }
      }
      this.render();
      this.trigger("moveend", this.center);
    }

    setUserLocation(lat, lng) {
      this.userPos = { lat, lng };
      this.renderMarkers();
    }

    setHomeLocation(lat, lng, radiusMeters) {
      this.homePos = lat && lng ? { lat, lng } : null;
      this.homeRadius = radiusMeters || 0;
      this.render();
    }

    setHomeRadius(radiusMeters) {
      this.homeRadius = radiusMeters || 0;
      this.renderSvg();
    }

    setSavedStops(stopsList = [], onClick) {
      this.savedStops = stopsList || [];
      if (onClick) this.onSavedStopClick = onClick;
      this.renderSavedStopsMarkers();
    }

    setStops(origStops = [], destStops = [], onStopClick) {
      this.stops = origStops || [];
      this.destStops = destStops || [];
      if (onStopClick) this.onStopClick = onStopClick;
      this.renderStopsMarkers();
    }

    setRouteStops(stopsList = [], onStopClick) {
      this.routeStops = stopsList || [];
      if (onStopClick) this.onRouteStopClick = onStopClick;
      this.renderRouteStopsMarkers();
    }

    setVehicles(veicsList = [], onBusClick) {
      this.vehicles = veicsList || [];
      if (onBusClick) this.onBusClick = onBusClick;
      this.renderVehiclesMarkers();
    }

    setSelection(busId = null, lineCode = null) {
      this.selectedBusId = busId || null;
      this.selectedLineCode = lineCode || null;
      this.renderCenterStopsMarkers();
      this.renderVehiclesMarkers();
    }

    setRoutes(routesMap) {
      this.routes = routesMap;
      this.renderSvg();
      this.renderCenterStopsMarkers();
      this.renderVehiclesMarkers();
    }

    setPicker(lat, lng, isHome) {
      this.pickerPos = { lat, lng };
      this.pickerTarget = isHome ? "dest" : "origin";
      this.renderMarkers();
    }

    clearPicker() {
      this.pickerPos = null;
      this.pickerTarget = null;
      this.renderMarkers();
    }

    resize() {
      this.clearTiles();
      this.render();
    }

    on(event, callback) {
      if (this.callbacks[event]) {
        this.callbacks[event].push(callback);
      }
    }

    trigger(event, data) {
      if (this.callbacks[event]) {
        this.callbacks[event].forEach((cb) => cb(data));
      }
    }
  }

  // --- STATE VARIABLES ---
  let map = null;
  let userCoords = { ...CANOAS_CENTRO };
  let homeCoords = null;
  let hasCenteredOnInitialGps = false;
  let walkingRadius = 1200; // padrão 1.2km

  // Origem e Destino do Trajeto Dinâmico
  let originMode = "gps"; // "gps", "home", "stop", "custom"
  let originCoords = { ...CANOAS_CENTRO };
  let originLabel = "Meu GPS (Posição Atual)";
  let originStop = null;

  let destMode = "home"; // "home", "gps", "stop", "custom"
  let destCoords = null;
  let destLabel = "Minha Casa";
  let destStop = null;

  const ROUTE_STYLES = [
    { id: 0, color: "#2563eb", name: "Azul", dash: null, label: "Sólido" },
    { id: 1, color: "#ef4444", name: "Vermelho", dash: "10, 8", label: "Tracejado" },
    { id: 2, color: "#10b981", name: "Verde", dash: null, label: "Sólido" },
    { id: 3, color: "#f59e0b", name: "Laranja", dash: "8, 6", label: "Tracejado" },
    { id: 4, color: "#8b5cf6", name: "Roxo", dash: null, label: "Sólido" }
  ];

  let activeRoutes = new Map(); // codIti -> { codIti, lineCode, lineName, color, dash, points }
  let currentMatches = [];
  let isFetching = false;
  let moveDebounceTimer = null;
  let searchDebounceTimer = null;
  let pickingTarget = null;
  let currentSelectedStop = null;
  let currentSelectedBus = null;
  const itiStopsCache = new Map();

  // Pending native asynchronous HTTP requests
  window.pendingNativeRequests = new Map();
  window.onNativeHttpResponse = function (reqId, status, b64Data) {
    const handler = window.pendingNativeRequests.get(reqId);
    if (handler) {
      window.pendingNativeRequests.delete(reqId);
      try {
        const decoded = new TextDecoder("utf-8").decode(
          Uint8Array.from(atob(b64Data), (c) => c.charCodeAt(0))
        );
        handler(status, decoded);
      } catch (err) {
        handler(-1, null);
      }
    }
  };

  // --- 5 NETWORK FALLBACKS ENGINE ---
  function callSiuJsonp(url) {
    return new Promise((resolve) => {
      const parts = url.split("/");
      const cbName = parts[parts.length - 1];
      const script = document.createElement("script");
      let resolved = false;

      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          cleanup();
          resolve({ sucesso: false, erro: "timeout" });
        }
      }, 7000);

      function cleanup() {
        clearTimeout(timer);
        if (script.parentNode) script.parentNode.removeChild(script);
      }

      window[cbName] = function (data) {
        if (!resolved) {
          resolved = true;
          cleanup();
          resolve(data);
        }
      };

      script.onerror = function () {
        if (!resolved) {
          resolved = true;
          cleanup();
          resolve({ sucesso: false, erro: "network_error" });
        }
      };

      script.src = url;
      document.body.appendChild(script);
    });
  }

  function getOfflineFallbackData(url) {
    if (url.includes("buscarParadasProximas")) {
      return {
        sucesso: true,
        paradas: [
          { cod: 1001, desc: "Estação Canoas / Centro - Av. Victor Barreto", x: -51.1804, y: -29.9189 },
          { cod: 1002, desc: "Praça do Avião - Av. Getúlio Vargas", x: -51.1785, y: -29.9165 },
          { cod: 1003, desc: "Canoas Shopping - Av. Guilherme Schell", x: -51.1865, y: -29.9142 },
          { cod: 1004, desc: "Estação Mathias Velho - Av. Guilherme Schell", x: -51.1872, y: -29.9048 },
          { cod: 1005, desc: "Hospital Universitário / ULBRA - Bairro São José", x: -51.1645, y: -29.8972 }
        ]
      };
    }
    if (url.includes("buscarPrevisoes") || url.includes("retornaLinhasQueAtendemParada")) {
      return {
        sucesso: true,
        previsoes: [],
        linhas: []
      };
    }
    return { sucesso: false };
  }

  async function smartFetch(url, isDirectSiu) {
    const epName = url.split("/").pop() || "req";

    // FALLBACK 1: Native Android Bridge Worker (Background Java HTTP, bypasses CORS, works on 4G)
    if (window.AndroidBridge && typeof window.AndroidBridge.httpGetAsync === "function") {
      try {
        const reqId = "req_" + Math.random().toString(36).substring(2, 9);
        const res = await new Promise((resolve) => {
          const timeout = setTimeout(() => {
            window.pendingNativeRequests.delete(reqId);
            resolve(null);
          }, 8000);

          window.pendingNativeRequests.set(reqId, (status, rawText) => {
            clearTimeout(timeout);
            if (status >= 200 && status < 400 && rawText) {
              try {
                let clean = rawText.trim();
                if (clean.includes("(") && clean.endsWith(")")) {
                  clean = clean.substring(clean.indexOf("(") + 1, clean.lastIndexOf(")"));
                }
                resolve(JSON.parse(clean));
              } catch (e) {
                resolve(null);
              }
            } else {
              resolve(null);
            }
          });

          window.AndroidBridge.httpGetAsync(reqId, url);
        });

        if (res && res.sucesso !== false && !res.erro) {
          logMsg(`Net [F1-Nativo OK] ${epName}`);
          return res;
        }
      } catch (e) {
        logMsg(`Net [F1-Nativo Falha] ${e.message}`);
      }
    }

    // FALLBACK 2: Servidor Proxy Local (PC e Navegador Mobile) - Rápido, sem CORS
    if (window.location.protocol.startsWith("http")) {
      try {
        const lanUrl = url.startsWith("/") ? url : `/proxy?url=${encodeURIComponent(url)}`;
        const res = await fetch(lanUrl, { signal: AbortSignal.timeout(6000) });
        if (res.ok) {
          const json = await res.json();
          if (json && json.sucesso !== false && !json.erro) {
            logMsg(`Net [F2-Proxy OK] ${epName}`);
            return json;
          }
        }
      } catch (e) {}
    }

    // FALLBACK 3: Dynamic JSONP Script Injection (Bypasses CORS for transit API on web and 4G)
    if (isDirectSiu || url.includes("siumobile")) {
      try {
        const res = await callSiuJsonp(url);
        if (res && res.sucesso !== false && !res.erro) {
          logMsg(`Net [F3-JSONP OK] ${epName}`);
          return res;
        }
      } catch (e) {
        logMsg(`Net [F3-JSONP Falha] ${e.message}`);
      }
    }

    // FALLBACK 4: Standard Browser Fetch
    try {
      const res = await fetch(url, { mode: "cors" });
      if (res.ok) {
        const json = await res.json();
        if (json && !json.erro) {
          logMsg(`Net [F4-Fetch OK] ${epName}`);
          return json;
        }
      }
    } catch (e) {}

    // FALLBACK 5: Canonical Offline Data
    logMsg(`Net [F5-Offline] ${epName}`);
    return getOfflineFallbackData(url);
  }

  // --- DOM Elements ---
  const statusIndicator = document.getElementById("status-indicator");
  let currentGpsStatusText = "Buscando GPS...";
  function setGpsStatus(state, label) {
    currentGpsStatusText = label || "Buscando GPS...";
    if (!statusIndicator) return;
    statusIndicator.classList.remove("searching", "connected", "fallback");
    statusIndicator.classList.add(state || "searching");
    statusIndicator.title = currentGpsStatusText;
    statusIndicator.setAttribute("aria-label", currentGpsStatusText);
  }
  if (statusIndicator) {
    statusIndicator.addEventListener("click", () => {
      showToast(`🛰️ ${currentGpsStatusText}`);
      detectUserLocation();
    });
  }
  const activeBusesCount = document.getElementById("active-buses-count");
  const labelOrigin = document.getElementById("label-origin");
  const labelDest = document.getElementById("label-dest");
  const iconOrigin = document.getElementById("icon-origin");
  const iconDest = document.getElementById("icon-dest");
  const btnOrigGps = document.getElementById("btn-orig-gps");
  const btnOrigHome = document.getElementById("btn-orig-home");
  const btnOrigMap = document.getElementById("btn-orig-map");
  const btnDestHome = document.getElementById("btn-dest-home");
  const btnDestGps = document.getElementById("btn-dest-gps");
  const btnDestMap = document.getElementById("btn-dest-map");
  const btnSwapRoute = document.getElementById("btn-swap-route");
  const radiusButtons = document.querySelectorAll(".btn-radius");
  const homeBusList = document.getElementById("home-bus-list");

  const btnSetStopOrig = document.getElementById("btn-set-stop-orig");
  const btnSetStopDest = document.getElementById("btn-set-stop-dest");

  const homeSavedAddress = document.getElementById("home-saved-address");
  const homeSavedCoords = document.getElementById("home-saved-coords");
  const btnConfigHomeFav = document.getElementById("btn-config-home-fav");
  const btnUseHomeAsDest = document.getElementById("btn-use-home-as-dest");
  const btnUseHomeAsOrig = document.getElementById("btn-use-home-as-orig");

  const aboutBtnSetHome = document.getElementById("about-btn-set-home");
  const aboutBtnOpenDev = document.getElementById("about-btn-open-dev");

  function markTripNeedsCalculation() {
    tripMatchesCalculated = false;
    const btn = document.getElementById("btn-calc-trip");
    if (btn) btn.classList.add("needs-calc");
    const list = document.getElementById("home-bus-list");
    if (list && originCoords && destCoords) {
      list.innerHTML = `
        <div class="empty-state" style="padding:16px 12px;text-align:center;">
          <div style="font-size:1.6rem;margin-bottom:6px;">🚀</div>
          <div style="font-weight:800;font-size:0.9rem;color:#fff;">Origem e Destino definidos!</div>
          <p style="font-size:0.75rem;color:var(--text-muted);margin:4px 0 10px 0;">
            Toque no botão <b>🚀 IR • Traçar Melhores Rotas</b> para calcular as opções disponíveis.
          </p>
        </div>
      `;
    }
  }

  function updateRouteUI() {
    if (labelOrigin) labelOrigin.textContent = originLabel;
    if (labelDest) labelDest.textContent = destLabel;

    if (iconOrigin) {
      iconOrigin.textContent = originMode === "home" ? "🏠" : (originMode === "stop" ? "🚏" : "📍");
    }
    if (iconDest) {
      iconDest.textContent = destMode === "home" ? "🏠" : (destMode === "stop" ? "🚏" : "🎯");
    }

    if (btnOrigGps) btnOrigGps.classList.toggle("active", originMode === "gps");
    if (btnOrigHome) btnOrigHome.classList.toggle("active", originMode === "home");
    if (btnOrigMap) btnOrigMap.classList.toggle("active", originMode === "custom" || originMode === "stop");

    if (btnDestHome) btnDestHome.classList.toggle("active", destMode === "home");
    if (btnDestGps) btnDestGps.classList.toggle("active", destMode === "gps");
    if (btnDestMap) btnDestMap.classList.toggle("active", destMode === "custom" || destMode === "stop");

    if (homeSavedAddress) {
      homeSavedAddress.textContent = homeCoords ? `Casa (${homeCoords.lat.toFixed(4)}, ${homeCoords.lng.toFixed(4)})` : "Casa não configurada";
    }
    if (homeSavedCoords) {
      homeSavedCoords.textContent = homeCoords ? "Local permanente salvo no dispositivo" : "Defina no mapa ou via GPS";
    }

    if (map) {
      if (originCoords) map.setUserLocation(originCoords.lat, originCoords.lng);
      if (destCoords) map.setHomeLocation(destCoords.lat, destCoords.lng, walkingRadius);
    }
  }

  const stopDetailsEmpty = document.getElementById("stop-details-empty");
  const stopDetailsContent = document.getElementById("stop-details-content");
  const stopTitle = document.getElementById("stop-title");
  const stopCode = document.getElementById("stop-code");
  const btnFavStop = document.getElementById("btn-fav-stop");
  const stopForecastsList = document.getElementById("stop-forecasts-list");
  const stopLinesWrap = document.getElementById("stop-lines-wrap");

  const busDetailsEmpty = document.getElementById("bus-details-empty");
  const busDetailsContent = document.getElementById("bus-details-content");
  const busCardTitle = document.getElementById("bus-card-title");
  const busCardDesc = document.getElementById("bus-card-desc");
  const btnFavLine = document.getElementById("btn-fav-line");
  const busTraceBtnSlot = document.getElementById("bus-trace-btn-slot");
  const busStopsTimeline = document.getElementById("bus-stops-timeline");

  const favStopsList = document.getElementById("fav-stops-list");
  const favLinesList = document.getElementById("fav-lines-list");

  const btnRefresh = document.getElementById("btn-refresh");
  const btnMyLoc = document.getElementById("btn-my-loc");
  const btnHomeLoc = document.getElementById("btn-home-loc");

  const activeRoutesTray = document.getElementById("active-routes-tray");
  const activeRoutesChips = document.getElementById("active-routes-chips");
  const btnClearAllRoutes = document.getElementById("btn-clear-all-routes");

  const pickerBanner = document.getElementById("picker-banner");
  const pickerTitle = document.getElementById("picker-title");
  const pickerSearchInput = document.getElementById("picker-search-input");
  const pickerSearchResults = document.getElementById("picker-search-results");
  const pickerBtnGps = document.getElementById("picker-btn-gps");
  const pickerBtnCancel = document.getElementById("picker-btn-cancel");
  const pickerBtnSave = document.getElementById("picker-btn-save");

  const toastNotice = document.getElementById("toast-notice");
  const mainPanel = document.getElementById("main-panel");
  const panelDragHandle = document.getElementById("panel-drag-handle");

  // Debug drawer elements
  const btnToggleLog = document.getElementById("btn-toggle-log");
  const btnCloseLog = document.getElementById("btn-close-log");
  const btnClearLog = document.getElementById("btn-clear-log");
  const debugLogDrawer = document.getElementById("debug-log-drawer");

  function showToast(msg) {
    if (!toastNotice) return;
    toastNotice.textContent = msg;
    toastNotice.style.display = "block";
    clearTimeout(toastNotice._timer);
    toastNotice._timer = setTimeout(() => {
      toastNotice.style.display = "none";
    }, 3200);
  }

  function calcDistanceMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  // --- Saved Preferences (LocalStorage) ---
  try {
    const savedHome = localStorage.getItem("busradar_home_coords");
    if (savedHome) {
      homeCoords = JSON.parse(savedHome);
      destCoords = { ...homeCoords };
      destLabel = "Minha Casa";
      destMode = "home";
    }
  } catch (e) {}

  try {
    const savedRadius = localStorage.getItem("busradar_walk_radius");
    if (savedRadius) {
      walkingRadius = parseInt(savedRadius, 10);
      radiusButtons.forEach((b) => {
        b.classList.toggle("active", parseInt(b.dataset.radius, 10) === walkingRadius);
      });
    }
  } catch (e) {}

  // --- Favorites Management ---
  function getFavorites() {
    try {
      const f = localStorage.getItem("busradar_favs");
      return f ? JSON.parse(f) : { stops: [], lines: [] };
    } catch (e) {
      return { stops: [], lines: [] };
    }
  }

  function saveFavorites(data) {
    try {
      localStorage.setItem("busradar_favs", JSON.stringify(data));
      if (map && data.stops) {
        map.setSavedStops(data.stops, (s) => selectStop(s, false));
      }
      renderFavoritesTab();
    } catch (e) {}
  }

  function isStopFavorite(cod) {
    const f = getFavorites();
    return f.stops.some((s) => s.cod == cod);
  }

  function toggleFavoriteStop(stop) {
    if (!stop) return;
    const f = getFavorites();
    const idx = f.stops.findIndex((s) => s.cod == stop.cod);
    if (idx >= 0) {
      f.stops.splice(idx, 1);
      showToast(`Parada ${stop.cod} removida dos favoritos.`);
    } else {
      const sLat = parseFloat(stop.y !== undefined ? stop.y : stop.lat);
      const sLng = parseFloat(stop.x !== undefined ? stop.x : stop.lng);
      f.stops.push({
        cod: stop.cod,
        desc: stop.desc || stop.descricao || `Parada ${stop.cod}`,
        x: sLng,
        y: sLat,
        lat: sLat,
        lng: sLng
      });
      showToast(`★ Parada ${stop.cod} salva nos favoritos!`);
    }
    saveFavorites(f);
    updateFavStopButton();
  }

  function isLineFavorite(lineCode) {
    if (!lineCode) return false;
    const f = getFavorites();
    return f.lines.some((l) => l.code === lineCode);
  }

  function toggleFavoriteLine(lineCode, lineName, codIti) {
    if (!lineCode) return;
    const f = getFavorites();
    const idx = f.lines.findIndex((l) => l.code === lineCode);
    if (idx >= 0) {
      f.lines.splice(idx, 1);
      showToast(`Linha ${lineCode} removida dos favoritos.`);
    } else {
      f.lines.push({
        code: lineCode,
        name: lineName || lineCode,
        codIti: codIti || null
      });
      showToast(`★ Linha ${lineCode} salva nos favoritos!`);
    }
    saveFavorites(f);
    updateFavLineButton();
  }

  function updateFavStopButton() {
    if (!currentSelectedStop || !btnFavStop) return;
    const saved = isStopFavorite(currentSelectedStop.cod);
    btnFavStop.textContent = saved ? "★ Salva" : "⭐ Salvar";
    btnFavStop.classList.toggle("active", saved);
  }

  function updateFavLineButton() {
    if (!currentSelectedBus || !btnFavLine) return;
    const code = currentSelectedBus.lineCode;
    const saved = isLineFavorite(code);
    btnFavLine.textContent = saved ? "★ Linha Salva" : "⭐ Salvar Linha";
    btnFavLine.classList.toggle("active", saved);
  }

  async function loadSavedStopETA(cod) {
    const el = document.getElementById(`fav-stop-eta-${cod}`);
    if (!el) return;
    try {
      const fcUrl = `${SIU_BASE}/V3/buscarPrevisoes/${cod}/false/0/POA/retornoJSON`;
      const data = await smartFetch(fcUrl, true);
      const prevs = (data.previsoes || []).slice(0, 4);
      const currentEl = document.getElementById(`fav-stop-eta-${cod}`);
      if (!currentEl) return;

      if (prevs.length === 0) {
        currentEl.innerHTML = `<span style="font-size:0.68rem;color:var(--text-muted);">🌙 Nenhum ônibus com GPS ativo detectado agora</span>`;
        return;
      }

      currentEl.innerHTML = prevs.map((p) => {
        const line = (p.sgLin || "Linha").replace(/^0+/, "");
        const time = p.prev || "Em trânsito";
        const isNear = time.includes("1 ") || time.includes("2 ") || time.includes("3 ") || time.includes("4 ");
        return `<span class="fav-stop-eta-pill ${isNear ? "near" : ""}">⏱️ <b>${line}</b>: ${time}</span>`;
      }).join("");
    } catch (e) {
      const currentEl = document.getElementById(`fav-stop-eta-${cod}`);
      if (currentEl) currentEl.innerHTML = `<span style="font-size:0.68rem;color:var(--text-muted);">Toque para consultar chegadas</span>`;
    }
  }

  function renderFavoritesTab() {
    updateRouteUI();
    const favs = getFavorites();
    if (map) {
      map.setSavedStops(favs.stops || [], (s) => selectStop(s, false));
    }
    if (!favStopsList || !favLinesList) return;

    // 1. Saved Stops
    if (!favs.stops || favs.stops.length === 0) {
      favStopsList.innerHTML = `<div class="empty-state"><p>Nenhuma parada salva ainda. Toque em qualquer parada no mapa e clique em ⭐ Salvar!</p></div>`;
    } else {
      favStopsList.innerHTML = "";
      favs.stops.forEach((s) => {
        const item = document.createElement("div");
        item.className = "fav-card";
        item.innerHTML = `
          <div class="fav-card-left">
            <span class="fav-card-icon">⭐</span>
            <div style="min-width:0;flex:1;">
              <div class="fav-card-name">${(s.desc || `Parada ${s.cod}`).split("-")[0].trim()}</div>
              <div class="fav-card-sub">Código: ${s.cod} • Toque para ver itinerário</div>
              <div class="fav-stop-eta-row" id="fav-stop-eta-${s.cod}">
                <span style="font-size:0.68rem;color:var(--accent-light);">🔄 Consultando previsões ao vivo...</span>
              </div>
            </div>
          </div>
          <div class="fav-card-actions">
            <button class="btn-fav-delete" title="Excluir dos favoritos">✕</button>
          </div>
        `;
        item.querySelector(".fav-card-left").onclick = () => {
          if (s.y && s.x && map) {
            map.setView(s.y, s.x, 16);
          }
          selectStop(s, false);
        };
        item.querySelector(".btn-fav-delete").onclick = (e) => {
          e.stopPropagation();
          toggleFavoriteStop(s);
        };
        favStopsList.appendChild(item);
        loadSavedStopETA(s.cod);
      });
    }

    // 2. Saved Lines
    if (!favs.lines || favs.lines.length === 0) {
      favLinesList.innerHTML = `<div class="empty-state"><p>Nenhuma linha salva ainda. Toque em um ônibus no mapa e clique em ⭐ Salvar Linha!</p></div>`;
    } else {
      favLinesList.innerHTML = "";
      favs.lines.forEach((l) => {
        const isTracked = l.codIti && activeRoutes.has(parseInt(l.codIti, 10));
        const item = document.createElement("div");
        item.className = "fav-card";
        item.innerHTML = `
          <div class="fav-card-left">
            <span class="fav-card-icon">🚌</span>
            <div style="min-width:0">
              <div class="fav-card-name">${l.code} - ${l.name}</div>
              <div class="fav-card-sub">${l.codIti ? "Traçado disponível" : "Linha favorita"}</div>
            </div>
          </div>
          <div class="fav-card-actions">
            <button class="btn-small btn-fav-sched" title="Ver quadro de horários">🕒</button>
            ${l.codIti ? `<button class="btn-small btn-fav-trace ${isTracked ? "active" : ""}">${isTracked ? "✕ Remover" : "+ Traçar"}</button>` : ""}
            <button class="btn-fav-delete" title="Excluir">✕</button>
          </div>
        `;
        const schedBtn = item.querySelector(".btn-fav-sched");
        if (schedBtn) {
          schedBtn.onclick = (e) => {
            e.stopPropagation();
            if (typeof window.openLineSchedule === "function") {
              window.openLineSchedule(l.code, l.name);
            }
          };
        }
        const traceBtn = item.querySelector(".btn-fav-trace");
        if (traceBtn && l.codIti) {
          traceBtn.onclick = (e) => {
            e.stopPropagation();
            window.toggleRoute(l.codIti, l.code, l.name);
          };
        }
        item.querySelector(".fav-card-left").onclick = () => {
          if (l.codIti) {
            window.toggleRoute(l.codIti, l.code, l.name);
          } else {
            showToast(`Linha ${l.code}`);
          }
        };
        item.querySelector(".btn-fav-delete").onclick = (e) => {
          e.stopPropagation();
          toggleFavoriteLine(l.code, l.name, l.codIti);
        };
        favLinesList.appendChild(item);
      });
    }
    if (typeof renderCommutePresets === "function") {
      renderCommutePresets();
    }
  }

  // --- INITIALIZE RADARMAP ---
  function initMap() {
    if (map) return;

    logMsg("Iniciando RadarMap nativo...");
    let savedLastGps = null;
    try {
      const rawLastGps = localStorage.getItem("busradar_last_gps");
      if (rawLastGps) savedLastGps = JSON.parse(rawLastGps);
    } catch (e) {}
    const initialLat = (savedLastGps && savedLastGps.lat) ? savedLastGps.lat : CANOAS_CENTRO.lat;
    const initialLng = (savedLastGps && savedLastGps.lng) ? savedLastGps.lng : CANOAS_CENTRO.lng;
    if (savedLastGps && savedLastGps.lat && savedLastGps.lng) {
      userCoords = { lat: savedLastGps.lat, lng: savedLastGps.lng };
      if (originMode === "gps") originCoords = { ...userCoords };
    }

    map = new RadarMap("map", {
      center: { lat: initialLat, lng: initialLng },
      zoom: 15
    });

    map.setUserLocation(userCoords.lat, userCoords.lng);
    if (homeCoords) {
      map.setHomeLocation(homeCoords.lat, homeCoords.lng, walkingRadius);
    }
    const initialFavs = getFavorites();
    map.setSavedStops(initialFavs.stops || [], (s) => selectStop(s, false));
    updateRouteUI();

    // Clique no pino do usuário centraliza a tela
    map.onUserLocClick = () => {
      detectUserLocation();
      if (originMode === "gps") {
        originCoords = { ...userCoords };
        updateRouteUI();
        triggerDataRefresh();
      }
      showToast("📍 Centralizado no seu GPS");
    };

    // Map click during location picking
    map.on("click", (latLng) => {
      if (pickingTarget) {
        map.setPicker(latLng.lat, latLng.lng, pickingTarget === "home" || pickingTarget === "dest");
      }
    });

    // Detecção exploratória de paradas no centro da tela (~250m de raio) e atualização de paradas das rotas
    let centerStopsDebounce = null;
    map.on("moveend", (center) => {
      if (centerStopsDebounce) clearTimeout(centerStopsDebounce);
      centerStopsDebounce = setTimeout(() => {
        handleCenterExploration(center);
        if (typeof updateRouteStopsWithEtas === "function") {
          updateRouteStopsWithEtas();
        }
      }, 350);
    });

    // No Android APK nativo (window.AndroidBridge), ocultar botões de download de APK
    if (window.AndroidBridge) {
      const dlCards = document.querySelectorAll("#btn-download-apk, #btn-header-download, .btn-download-apk-card");
      dlCards.forEach((el) => {
        el.style.display = "none";
      });
    }

    setupDraggablePanel();
    collapsePanel();
    renderFavoritesTab();
    initTrensurb();
    detectUserLocation();
    triggerDataRefresh();
    handleCenterExploration(map.getCenter());

    setTimeout(() => {
      if (map) map.resize();
    }, 250);
  }

  // --- GPS Location Handling ---
  window.onNativeGpsLocation = function (lat, lng) {
    if (!lat || !lng) return;
    const fLat = parseFloat(lat);
    const fLng = parseFloat(lng);
    if (isNaN(fLat) || isNaN(fLng)) return;

    userCoords = { lat: fLat, lng: fLng };
    try { localStorage.setItem("busradar_last_gps", JSON.stringify(userCoords)); } catch (e) {}
    if (originMode === "gps") {
      originCoords = { lat: fLat, lng: fLng };
      originLabel = "Meu GPS (Posição Atual)";
    }
    if (destMode === "gps") {
      destCoords = { lat: fLat, lng: fLng };
      destLabel = "Meu GPS (Posição Atual)";
    }
    updateRouteUI();
    if (map) {
      map.setUserLocation(userCoords.lat, userCoords.lng);
      if (!hasCenteredOnInitialGps) {
        hasCenteredOnInitialGps = true;
        map.setView(userCoords.lat, userCoords.lng, 16);
      }
    }
    setGpsStatus("connected", "GPS Conectado");
    logMsg(`GPS Nativo recebido: ${fLat.toFixed(5)}, ${fLng.toFixed(5)}`);
    triggerDataRefresh();
  };

  function detectUserLocation() {
    setGpsStatus("searching", "Buscando GPS...");

    // 1. Android Native GPS Provider
    if (window.AndroidBridge && typeof window.AndroidBridge.requestGpsLocation === "function") {
      try {
        logMsg("Solicitando fix via AndroidBridge...");
        window.AndroidBridge.requestGpsLocation();
      } catch (err) {
        logMsg("Erro no AndroidBridge.requestGpsLocation: " + err.message);
      }
    }

    // 2. Browser Geolocation API
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          userCoords = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude
          };
          try { localStorage.setItem("busradar_last_gps", JSON.stringify(userCoords)); } catch (e) {}
          if (originMode === "gps") {
            originCoords = { ...userCoords };
            originLabel = "Meu GPS (Posição Atual)";
          }
          if (destMode === "gps") {
            destCoords = { ...userCoords };
            destLabel = "Meu GPS (Posição Atual)";
          }
          updateRouteUI();
          if (map) {
            map.setUserLocation(userCoords.lat, userCoords.lng);
            if (!hasCenteredOnInitialGps) {
              hasCenteredOnInitialGps = true;
              map.setView(userCoords.lat, userCoords.lng, 16);
            }
          }
          setGpsStatus("connected", "GPS Conectado");
          logMsg(`GPS Web recebido: ${userCoords.lat.toFixed(5)}, ${userCoords.lng.toFixed(5)}`);
          triggerDataRefresh();
        },
        (err) => {
          logMsg(`GPS Web indisponível: ${err.message}. Mantendo Centro de Canoas.`);
          setGpsStatus("fallback", "GPS indisponível (Centro de Canoas)");
        },
        { timeout: 7000, enableHighAccuracy: true, maximumAge: 10000 }
      );
    }
  }

  // Radius button selection
  radiusButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      radiusButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      walkingRadius = parseInt(btn.dataset.radius, 10);
      localStorage.setItem("busradar_walk_radius", walkingRadius);
      if (map && homeCoords) {
        map.setHomeRadius(walkingRadius);
      }
      showToast(
        `Raio ajustado para ${walkingRadius >= 1000 ? (walkingRadius / 1000).toFixed(1) + "km" : walkingRadius + "m"}`
      );
      triggerDataRefresh();
    });
  });

  if (btnMyLoc) {
    btnMyLoc.addEventListener("click", () => {
      hasCenteredOnInitialGps = false;
      detectUserLocation();
      if (userCoords && map) {
        map.setView(userCoords.lat, userCoords.lng, 16);
      }
      if (originMode === "gps") {
        originCoords = { ...userCoords };
        updateRouteUI();
        triggerDataRefresh();
      }
      showToast("📍 Centralizado no seu GPS");
      expandPanel();
    });
  }

  if (btnHomeLoc) {
    btnHomeLoc.addEventListener("click", () => {
      if (homeCoords && map) {
        map.setView(homeCoords.lat, homeCoords.lng, 16);
        showToast("🏠 Centralizado em Minha Casa");
        expandPanel();
      } else {
        openLocationPicker("home");
      }
    });
  }

  if (btnRefresh) {
    btnRefresh.addEventListener("click", () => {
      // 1. Limpa caches de busca genéricos e memória persistente de veículos
      lastBusesAroundList = [];
      knownOriginStops.clear();
      knownDestStops.clear();
      routeVehiclesMap.clear();
      persistentVehicleStore.clear();
      itineraryPointsCache.clear();

      // 2. Limpa marcadores genéricos do mapa para recarregar do zero
      if (map) {
        map.setStops([], []);
        map.setVehicles([]);
      }

      // 3. PRIORIDADE ABSOLUTA: Aplica imediatamente paradas e linhas salvas
      const favs = getFavorites();
      if (map && favs.stops) {
        map.setSavedStops(favs.stops, (s) => selectStop(s, false));
      }

      showToast("🔄 Atualizando do zero... Priorizando paradas e linhas salvas!");

      // 4. Dispara busca imediata para as linhas favoritas e traçadas
      (favs.lines || []).forEach((l) => {
        if (l.codIti) fetchBusesForIti(l.codIti);
      });
      for (const iti of activeRoutes.keys()) {
        fetchBusesForIti(iti);
      }

      // 5. Atualiza dados gerais de GPS e paradas da região
      triggerDataRefresh();
      expandPanel();
    });
  }

  // --- Location Picker (Preserves current map position without snapping back!) ---
  function openLocationPicker(target) {
    if (!map) return;
    pickingTarget = target;
    pickerBanner.classList.add("active");
    pickerSearchInput.value = "";
    pickerSearchResults.style.display = "none";
    expandPanel();

    if (target === "home") {
      pickerTitle.innerHTML = "🏠 Definindo Sua Casa";
    } else if (target === "origin") {
      pickerTitle.innerHTML = "📍 Definindo Ponto de Origem";
    } else {
      pickerTitle.innerHTML = "🎯 Definindo Ponto de Destino";
    }

    const center = map.getCenter();
    map.setPicker(center.lat, center.lng, target === "home" || target === "dest");
    showToast("Toque no mapa para definir a posição.");
  }

  function closeLocationPicker() {
    pickerBanner.classList.remove("active");
    if (map) map.clearPicker();
    pickingTarget = null;
  }

  // Origem: Pills de Seleção Rápida
  if (btnOrigGps) {
    btnOrigGps.addEventListener("click", (e) => {
      e.stopPropagation();
      originMode = "gps";
      originStop = null;
      if (userCoords) {
        originCoords = { ...userCoords };
        originLabel = "Meu GPS (Posição Atual)";
      } else {
        originLabel = "Buscando GPS...";
      }
      detectUserLocation();
      updateRouteUI();
      showToast("📍 Origem: Meu GPS");
      triggerDataRefresh();
      expandPanel();
    });
  }

  if (btnOrigHome) {
    btnOrigHome.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!homeCoords) {
        showToast("Defina sua casa primeiro no mapa.");
        openLocationPicker("home");
        return;
      }
      originMode = "home";
      originStop = null;
      originCoords = { ...homeCoords };
      originLabel = "Minha Casa";
      updateRouteUI();
      showToast("🏠 Origem: Minha Casa");
      triggerDataRefresh();
      expandPanel();
    });
  }

  if (btnOrigMap) {
    btnOrigMap.addEventListener("click", (e) => {
      e.stopPropagation();
      openLocationPicker("origin");
    });
  }

  // Destino: Pills de Seleção Rápida
  if (btnDestHome) {
    btnDestHome.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!homeCoords) {
        showToast("Defina sua casa primeiro no mapa.");
        openLocationPicker("home");
        return;
      }
      destMode = "home";
      destStop = null;
      destCoords = { ...homeCoords };
      destLabel = "Minha Casa";
      updateRouteUI();
      showToast("🏠 Destino: Minha Casa");
      triggerDataRefresh();
      expandPanel();
    });
  }

  if (btnDestGps) {
    btnDestGps.addEventListener("click", (e) => {
      e.stopPropagation();
      destMode = "gps";
      destStop = null;
      if (userCoords) {
        destCoords = { ...userCoords };
        destLabel = "Meu GPS (Posição Atual)";
      } else {
        destLabel = "Buscando GPS...";
      }
      detectUserLocation();
      updateRouteUI();
      showToast("🎯 Destino: Meu GPS");
      triggerDataRefresh();
      expandPanel();
    });
  }

  if (btnDestMap) {
    btnDestMap.addEventListener("click", (e) => {
      e.stopPropagation();
      openLocationPicker("dest");
    });
  }

  // Inverter Sentido (Origem ⇄ Destino) com 1 toque
  if (btnSwapRoute) {
    btnSwapRoute.addEventListener("click", (e) => {
      e.stopPropagation();
      const tempMode = originMode;
      const tempCoords = originCoords ? { ...originCoords } : null;
      const tempLabel = originLabel;
      const tempStop = originStop;

      originMode = destMode;
      originCoords = destCoords ? { ...destCoords } : null;
      originLabel = destLabel;
      originStop = destStop;

      destMode = tempMode;
      destCoords = tempCoords;
      destLabel = tempLabel;
      destStop = tempStop;

      updateRouteUI();
      showToast("⇅ Sentido invertido!");
      triggerDataRefresh();
      expandPanel();
    });
  }

  // Quick Action Buttons on Selected Stop (Tab 2)
  if (btnSetStopOrig) {
    btnSetStopOrig.addEventListener("click", () => {
      if (!currentSelectedStop) return;
      originMode = "stop";
      originStop = currentSelectedStop;
      originCoords = { lat: currentSelectedStop.y, lng: currentSelectedStop.x };
      const stopName = (currentSelectedStop.desc || `Parada ${currentSelectedStop.cod}`).split("-")[0].trim();
      originLabel = `🚏 ${stopName}`;
      updateRouteUI();
      showToast(`📍 Origem definida para: ${stopName}`);
      switchTab("tab-home");
      triggerDataRefresh();
      expandPanel();
    });
  }

  if (btnSetStopDest) {
    btnSetStopDest.addEventListener("click", () => {
      if (!currentSelectedStop) return;
      destMode = "stop";
      destStop = currentSelectedStop;
      destCoords = { lat: currentSelectedStop.y, lng: currentSelectedStop.x };
      const stopName = (currentSelectedStop.desc || `Parada ${currentSelectedStop.cod}`).split("-")[0].trim();
      destLabel = `🎯 ${stopName}`;
      updateRouteUI();
      showToast(`🎯 Destino definido para: ${stopName}`);
      switchTab("tab-home");
      triggerDataRefresh();
      expandPanel();
    });
  }

  // Home Favorites Management (Tab 4)
  if (btnConfigHomeFav) {
    btnConfigHomeFav.addEventListener("click", () => {
      openLocationPicker("home");
    });
  }

  if (btnUseHomeAsDest) {
    btnUseHomeAsDest.addEventListener("click", () => {
      if (!homeCoords) {
        showToast("Defina sua casa primeiro no mapa.");
        openLocationPicker("home");
        return;
      }
      destMode = "home";
      destStop = null;
      destCoords = { ...homeCoords };
      destLabel = "Minha Casa";
      updateRouteUI();
      switchTab("tab-home");
      showToast("🏠 Destino alterado para Minha Casa!");
      triggerDataRefresh();
      expandPanel();
    });
  }

  if (btnUseHomeAsOrig) {
    btnUseHomeAsOrig.addEventListener("click", () => {
      if (!homeCoords) {
        showToast("Defina sua casa primeiro no mapa.");
        openLocationPicker("home");
        return;
      }
      originMode = "home";
      originStop = null;
      originCoords = { ...homeCoords };
      originLabel = "Minha Casa";
      updateRouteUI();
      switchTab("tab-home");
      showToast("🏠 Origem alterada para Minha Casa!");
      triggerDataRefresh();
      expandPanel();
    });
  }

  // Setup rows click
  document.querySelectorAll(".setup-row").forEach((row) => {
    row.addEventListener("click", (e) => {
      expandPanel();
      if (!e.target.closest("button")) {
        if (row.id === "row-dest") {
          openLocationPicker("dest");
        } else if (row.id === "row-origin") {
          openLocationPicker("origin");
        }
      }
    });
  });

  if (pickerBtnCancel) {
    pickerBtnCancel.addEventListener("click", () => {
      closeLocationPicker();
      expandPanel();
    });
  }

  if (pickerBtnSave) {
    pickerBtnSave.addEventListener("click", () => {
      if (!map || !map.pickerPos) return;
      const pos = map.pickerPos;

      if (pickingTarget === "home") {
        homeCoords = { lat: pos.lat, lng: pos.lng };
        localStorage.setItem("busradar_home_coords", JSON.stringify(homeCoords));
        if (destMode === "home") {
          destCoords = { ...homeCoords };
          destLabel = "Minha Casa";
        }
        if (originMode === "home") {
          originCoords = { ...homeCoords };
          originLabel = "Minha Casa";
        }
        map.setHomeLocation(homeCoords.lat, homeCoords.lng, walkingRadius);
        showToast("✓ Local de Casa salvo com sucesso!");
      } else if (pickingTarget === "origin") {
        originMode = "custom";
        originStop = null;
        originCoords = { lat: pos.lat, lng: pos.lng };
        originLabel = `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}`;
        if (map) map.setUserLocation(originCoords.lat, originCoords.lng);
        showToast("✓ Ponto de origem atualizado!");
      } else if (pickingTarget === "dest") {
        destMode = "custom";
        destStop = null;
        destCoords = { lat: pos.lat, lng: pos.lng };
        destLabel = `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}`;
        showToast("✓ Ponto de destino atualizado!");
      }

      updateRouteUI();
      closeLocationPicker();
      expandPanel();
      triggerDataRefresh();
    });
  }

  if (pickerBtnGps) {
    pickerBtnGps.addEventListener("click", () => {
      if (userCoords && map) {
        map.setPicker(userCoords.lat, userCoords.lng, pickingTarget === "home" || pickingTarget === "dest");
        map.setView(userCoords.lat, userCoords.lng, 16);
      }
    });
  }

  // Address search via Nominatim
  if (pickerSearchInput) {
    pickerSearchInput.addEventListener("input", (e) => {
      clearTimeout(searchDebounceTimer);
      const query = e.target.value.trim();
      if (query.length < 3) {
        pickerSearchResults.style.display = "none";
        return;
      }

      searchDebounceTimer = setTimeout(async () => {
        try {
          const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=br&limit=5&q=${encodeURIComponent(query)}`;
          const res = await fetch(url);
          const results = await res.json();

          if (results.length === 0) {
            pickerSearchResults.style.display = "none";
            return;
          }

          pickerSearchResults.innerHTML = "";
          results.forEach((item) => {
            const div = document.createElement("div");
            div.className = "search-result-item";
            div.textContent = item.display_name;
            div.onclick = () => {
              const lat = parseFloat(item.lat);
              const lng = parseFloat(item.lon);
              if (map) {
                map.setPicker(lat, lng, pickingTarget === "home" || pickingTarget === "dest");
                map.setView(lat, lng, 16);
              }
              pickerSearchResults.style.display = "none";
              pickerSearchInput.value = item.display_name.split(",")[0];
            };
            pickerSearchResults.appendChild(div);
          });

          pickerSearchResults.style.display = "block";
        } catch (err) {}
      }, 400);
    });
  }

  // --- Main Data Refresh & Matching Engine ---
  let tripMatchesCalculated = false;

  function triggerDataRefresh() {
    if (isFetching) return;
    isFetching = true;
    if (btnRefresh) btnRefresh.classList.add("spinning");

    const center = map ? map.getCenter() : (originCoords || userCoords || CANOAS_CENTRO);
    fetchBusesAround(center.lat, center.lng);

    for (const iti of activeRoutes.keys()) {
      fetchBusesForIti(iti);
    }

    const favs = getFavorites();
    (favs.lines || []).forEach((l) => {
      if (l.codIti && !activeRoutes.has(l.codIti)) {
        fetchBusesForIti(l.codIti);
      }
    });

    if (destCoords && originCoords && tripMatchesCalculated) {
      fetchTripMatches();
    } else if (originCoords) {
      fetchStopsForRegion(originCoords.lat, originCoords.lng);
      if (activeBusesCount && !tripMatchesCalculated) {
        activeBusesCount.textContent = "🎯 Toque em IR para traçar rotas";
      }
      isFetching = false;
      if (btnRefresh) btnRefresh.classList.remove("spinning");
    } else {
      isFetching = false;
      if (btnRefresh) btnRefresh.classList.remove("spinning");
    }
  }

  // Client-Side Matching (Suporta GPS, Casa, Parada Selecionada e Ponto Customizado)
  async function runClientSideMatch(origCoords, destCoords, radius, forcedOrigStop = null, forcedDestStop = null) {
    try {
      let origStops = [];
      let destStops = [];
      const destCodes = new Set();
      const destStopsMap = new Map();

      // 1. Destination Stops
      if (forcedDestStop) {
        const stopObj = { ...forcedDestStop, distance_to_dest_m: 0, isDest: true };
        destStops = [stopObj];
        destCodes.add(forcedDestStop.cod);
        destStopsMap.set(forcedDestStop.cod, stopObj);
      } else if (destCoords) {
        const destUrl = `${SIU_BASE}/V3/buscarParadasProximas/${destCoords.lng}/${destCoords.lat}/0/POA/retornoJSONH`;
        const destData = await smartFetch(destUrl, true);
        const rawDest = destData.paradas || [];
        rawDest.forEach((s) => {
          const d = calcDistanceMeters(destCoords.lat, destCoords.lng, s.y, s.x);
          if (d <= radius) {
            const stopObj = { ...s, distance_to_dest_m: Math.round(d), isDest: true };
            destStops.push(stopObj);
            destCodes.add(s.cod);
            destStopsMap.set(s.cod, stopObj);
          }
        });
      }

      // 2. Origin Stops
      if (forcedOrigStop) {
        origStops = [{ ...forcedOrigStop, distance_to_orig_m: 0 }];
      } else if (origCoords) {
        const origUrl = `${SIU_BASE}/V3/buscarParadasProximas/${origCoords.lng}/${origCoords.lat}/0/POA/retornoJSONH`;
        const origData = await smartFetch(origUrl, true);
        const rawOrig = origData.paradas || [];
        origStops = rawOrig.slice(0, 10);
      }

      if (origStops.length === 0 || destStops.length === 0) {
        return { matches: [], orig_stops: origStops, dest_stops: destStops, vehicles: {} };
      }

      const busCandidates = [];
      const itisToCheck = new Set();

      const prevPromises = origStops.slice(0, 5).map(async (st) => {
        try {
          const pUrl = `${SIU_BASE}/V3/buscarPrevisoes/${st.cod}/false/0/POA/retornoJSON`;
          const pData = await smartFetch(pUrl, true);
          (pData.previsoes || []).forEach((p) => {
            if (p.codItinerario) {
              busCandidates.push({ ...p, orig_stop: st });
              itisToCheck.add(p.codItinerario);
            }
          });
        } catch (e) {}
      });
      await Promise.all(prevPromises);

      const itiPromises = [...itisToCheck].map(async (iti) => {
        if (itiStopsCache.has(iti)) return;
        try {
          const itiUrl = `${SIU_BASE}/buscarParadasPorItiComCoordenadas/${iti}/0/retornoJSONPontosItinerario`;
          const itiData = await smartFetch(itiUrl, true);
          if (itiData.paradas && itiData.paradas.length > 0) {
            itiStopsCache.set(iti, itiData.paradas);
          }
        } catch (e) {}
      });
      await Promise.all(itiPromises);

      const matchedBuses = [];
      const matchedItis = new Set();

      busCandidates.forEach((item) => {
        const iti = item.codItinerario;
        const origCod = item.orig_stop.cod;
        const seq = itiStopsCache.get(iti) || [];

        let origIdx = -1;
        let destMatch = null;

        for (let i = 0; i < seq.length; i++) {
          if (seq[i].cod == origCod && origIdx === -1) {
            origIdx = i;
          } else if (origIdx !== -1 && destCodes.has(seq[i].cod)) {
            destMatch = destStopsMap.get(seq[i].cod) || seq[i];
            break;
          }
        }

        if (origIdx !== -1 && destMatch) {
          matchedItis.add(iti);
          matchedBuses.push({
            ...item,
            dest_stop: destMatch
          });
        }
      });

      const vehiclesMap = {};
      const vPromises = [...matchedItis].map(async (iti) => {
        try {
          const vUrl = `${SIU_BASE}/V3/retornaVeiculosMapa/${iti}/0/POA/retornoJSONVeiculos`;
          const vRes = await smartFetch(vUrl, true);
          vehiclesMap[iti] = vRes.veiculos || [];
        } catch (e) {}
      });
      await Promise.all(vPromises);

      return {
        matches: matchedBuses,
        orig_stops: origStops,
        dest_stops: destStops,
        vehicles: vehiclesMap
      };
    } catch (e) {
      return { matches: [], orig_stops: [], dest_stops: [], vehicles: {} };
    }
  }

  async function fetchTripMatches() {
    if (!originCoords || !destCoords) {
      if (originCoords) {
        fetchStopsForRegion(originCoords.lat, originCoords.lng);
      }
      return;
    }

    try {
      let data = null;

      if (window.location.protocol.startsWith("http")) {
        try {
          const endpoint = `/api/match?origLat=${originCoords.lat}&origLng=${originCoords.lng}&destLat=${destCoords.lat}&destLng=${destCoords.lng}&destRadius=${walkingRadius}`;
          data = await smartFetch(endpoint);
        } catch (e) {}
      }

      if (!data || !data.matches) {
        data = await runClientSideMatch(originCoords, destCoords, walkingRadius, originStop, destStop);
      }

      currentMatches = data.matches || [];
      if (activeBusesCount) {
        const destTitle = destMode === "home" ? "pra casa" : "ao destino";
        activeBusesCount.textContent = `🚌 ${currentMatches.length} opções ${destTitle}`;
      }

      if (map) {
        if (data.orig_stops && data.orig_stops.length > 0) {
          data.orig_stops.forEach((s) => {
            const sLat = parseFloat(s.lat !== undefined ? s.lat : s.y);
            const sLng = parseFloat(s.lng !== undefined ? s.lng : s.x);
            s.lat = sLat; s.lng = sLng; s.y = sLat; s.x = sLng;
            knownOriginStops.set(s.cod, s);
          });
        }
        if (data.dest_stops && data.dest_stops.length > 0) {
          data.dest_stops.forEach((s) => {
            const sLat = parseFloat(s.lat !== undefined ? s.lat : s.y);
            const sLng = parseFloat(s.lng !== undefined ? s.lng : s.x);
            s.lat = sLat; s.lng = sLng; s.y = sLat; s.x = sLng;
            knownDestStops.set(s.cod, s);
          });
        }
        const origList = (data.orig_stops && data.orig_stops.length > 0) ? data.orig_stops : Array.from(knownOriginStops.values());
        const destList = (data.dest_stops && data.dest_stops.length > 0) ? data.dest_stops : Array.from(knownDestStops.values());
        map.setStops(origList, destList, (stop) => selectStop(stop, stop.isDest));
        if (data.vehicles && typeof data.vehicles === "object") {
          const tripVeics = [];
          Object.keys(data.vehicles).forEach((iti) => {
            (data.vehicles[iti] || []).forEach((v) => tripVeics.push({ ...v, codIti: iti }));
          });
          if (tripVeics.length > 0) {
            lastBusesAroundList = tripVeics;
          }
        }
        mergeAndRenderVehicles();
      }
      renderTripMatchesList();
    } catch (err) {
      logMsg("Erro em fetchTripMatches: " + err.message);
    } finally {
      isFetching = false;
      if (btnRefresh) btnRefresh.classList.remove("spinning");
    }
  }
  const fetchHomeMatches = fetchTripMatches;

  function renderTripMatchesList() {
    if (!homeBusList) return;
    const radLabel = walkingRadius >= 1000 ? `${(walkingRadius / 1000).toFixed(1)}km` : `${walkingRadius}m`;
    const destName = destMode === "home" ? "casa" : "destino";

    // 1. Informações dos trens em tempo real para a rota multimodal
    const trains = typeof calculateTrensurbTrains === "function" ? calculateTrensurbTrains() : [];
    const nextSouthTrain = trains.find((t) => !t.isNorth);
    const nextTrainIsNew = nextSouthTrain && nextSouthTrain.isNewModel;
    const trainModelGlass = nextTrainIsNew
      ? `<span class="train-glass-tag glass-yellow" style="position:static;display:inline-block;padding:1px 6px;margin-left:4px;">❄️ AR NOVO</span>`
      : `<span class="train-glass-tag glass-white" style="position:static;display:inline-block;padding:1px 6px;margin-left:4px;">💨 S100</span>`;
    const nextEtaStr = nextSouthTrain ? `Trem chegando em ~${nextSouthTrain.etaMin} min` : "Trens a cada 10-12 min";

    // Detecta se a viagem se beneficia do corredor multimodal metropolitano (Canoas ⇄ Porto Alegre / Mercado)
    const isCanoasOrig = originCoords && originCoords.lat > -29.99;
    const isPoaDest = destCoords && destCoords.lat <= -29.99;
    const isCorridorTrip = isCanoasOrig && (isPoaDest || (destLabel || "").toLowerCase().includes("mercado") || (destLabel || "").toLowerCase().includes("trabalho") || (destLabel || "").toLowerCase().includes("poa") || (destLabel || "").toLowerCase().includes("estação"));

    let multimodalHtml = "";
    if (showTrensurb) {
      if (isCorridorTrip) {
        multimodalHtml = `
        <div class="multimodal-trip-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <span style="font-weight:800;font-size:0.88rem;color:#38bdf8;">⚡ Rota Integrada Mais Rápida (Ônibus + Metrô)</span>
            <span style="background:#10b981;color:#fff;font-size:0.65rem;padding:2px 7px;border-radius:10px;font-weight:800;">Economize ~40 min</span>
          </div>
          <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:10px;">
            <span style="font-size:1.25rem;font-weight:900;color:#fff;">~34 min</span>
            <span style="font-size:0.72rem;color:#94a3b8;">vs 1h 15 min no trânsito rodoviário</span>
          </div>

          <div class="multimodal-step-row">
            <div class="multimodal-step-icon">🚶‍♂️</div>
            <div style="flex:1;">
              <div style="font-weight:700;font-size:0.78rem;color:#fff;">Caminhada até parada local</div>
              <div style="font-size:0.68rem;color:#94a3b8;">~2 min a pé até Rua Açucena / Mathias Velho</div>
            </div>
          </div>

          <div class="multimodal-step-row">
            <div class="multimodal-step-icon">🚌</div>
            <div style="flex:1;">
              <div style="font-weight:700;font-size:0.78rem;color:#fff;">Ônibus Local (5106 / TM2 / 5103) até Estação de Trem</div>
              <div style="font-size:0.68rem;color:#cbd5e1;">Desembarque na <b>Estação Mathias Velho</b> ou <b>Canoas</b> (~12 min)</div>
            </div>
          </div>

          <div class="multimodal-step-row">
            <div class="multimodal-step-icon">🚈</div>
            <div style="flex:1;">
              <div style="display:flex;align-items:center;gap:6px;">
                <span style="font-weight:800;font-size:0.8rem;color:#38bdf8;">Trensurb Sentido Sul (Mercado)</span>
                ${trainModelGlass}
              </div>
              <div style="font-size:0.68rem;color:#cbd5e1;">${nextEtaStr} • 18 min expressos sem trânsito até Porto Alegre</div>
            </div>
          </div>

          <div class="multimodal-step-row" style="padding-bottom:0;">
            <div class="multimodal-step-icon" style="background:#10b981;border-color:#10b981;color:#fff;">🏁</div>
            <div style="flex:1;">
              <div style="font-weight:700;font-size:0.78rem;color:#fff;">Chegada no Destino (Estação Mercado / Porto Alegre)</div>
              <div style="font-size:0.68rem;color:#94a3b8;">Desembarque rápido no Centro de Porto Alegre</div>
            </div>
          </div>

          <div style="margin-top:10px;display:flex;gap:6px;">
            <button class="btn-primary" style="flex:1;background:#0284c7;padding:7px;font-size:0.75rem;border-radius:8px;" onclick="window.traceIntegratedMultimodalRoute()">
              🗺 Traçar Rota Integrada no Mapa
            </button>
          </div>
        </div>
      `;
      } else {
        multimodalHtml = `
        <div class="trensurb-route-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <span style="font-weight:800;font-size:0.88rem;color:#38bdf8;">🚈 Linha 1 Trensurb (Metrô POA ⇄ Canoas)</span>
            <span style="background:#0284c7;color:#fff;font-size:0.65rem;padding:2px 6px;border-radius:6px;font-weight:700;">Alta Frequência</span>
          </div>
          <div style="font-size:0.75rem;color:#cbd5e1;margin-bottom:8px;">
            Ligação expressa Canoas ⇄ Mercado (~18 min). Trens com ar condicionado a cada 10-12 min.
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn-primary" style="flex:1;padding:6px;font-size:0.75rem;background:#0284c7;border-radius:8px;" onclick="window.focusTrensurbTrack()">🗺 Ver Estações e Trens no Mapa</button>
          </div>
        </div>
      `;
      }
    }

    if (currentMatches.length === 0) {
      homeBusList.innerHTML = `
        ${multimodalHtml}
        <div class="empty-state">
          <p>Nenhum ônibus em circulação direta agora das paradas de Origem até ${radLabel} a pé do ${destName}.</p>
          ${showTrensurb ? '<small style="color:var(--text-muted)">Utilize a Rota Integrada Ônibus + Metrô Trensurb acima para chegar rapidamente sem trânsito.</small>' : ''}
        </div>
      `;
      return;
    }

    homeBusList.innerHTML = multimodalHtml;
    currentMatches.forEach((m) => {
      const isSoon = m.prev && (m.prev.includes("1 ") || m.prev.includes("2 ") || m.prev.includes("3 ") || m.prev.includes("Minutos"));
      const isTracked = m.codItinerario && activeRoutes.has(parseInt(m.codItinerario, 10));
      const walkM = m.dest_stop && m.dest_stop.distance_to_dest_m ? `${m.dest_stop.distance_to_dest_m}m a pé de ${destName}` : "";

      const card = document.createElement("div");
      card.className = "bus-card";
      card.innerHTML = `
        <div class="bus-header">
          <span class="bus-badge">${m.sgLin || "LINHA"}</span>
          <span class="bus-eta ${isSoon ? "soon" : ""}">⏱️ ${m.prev || "Em trânsito"}</span>
        </div>
        <div class="bus-name">${m.apelidoLinha || m.sgLin}</div>
        <div class="bus-route-path">
          <div>🚏 <b>Embarque:</b> ${(m.orig_stop ? m.orig_stop.desc : "").split("-")[0]}</div>
          <div>🏁 <b>Descida:</b> ${(m.dest_stop ? m.dest_stop.desc : "").split("-")[0]} <span style="color:var(--accent-light);font-weight:bold">${walkM ? `(${walkM})` : ""}</span></div>
        </div>
        <div class="bus-footer">
          <span>Veículo: <b>${m.numVeicGestor || "GPS Ativo"}</b></span>
          ${
            m.codItinerario
              ? `<button class="btn-trace ${isTracked ? "active" : ""}" data-trace-iti="${m.codItinerario}" onclick="window.toggleRoute(${m.codItinerario}, '${m.sgLin || ""}', '${m.apelidoLinha || ""}')">
                  ${isTracked ? "✕ Remover" : "+ Traçar"}
                 </button>`
              : ""
          }
        </div>
      `;
      homeBusList.appendChild(card);
    });
  }
  const renderHomeMatchesList = renderTripMatchesList;

  const knownOriginStops = new Map();
  const knownDestStops = new Map();

  async function fetchStopsForRegion(lat, lng) {
    try {
      const fallbackUrl = `${SIU_BASE}/V3/buscarParadasProximas/${lng}/${lat}/0/POA/retornoJSONH`;
      const data = await smartFetch(fallbackUrl, true);
      const rawStops = data.stops || data.paradas || [];
      rawStops.forEach((s) => {
        const sLat = parseFloat(s.lat !== undefined ? s.lat : s.coordY !== undefined ? s.coordY : s.y);
        const sLng = parseFloat(s.lng !== undefined ? s.lng : s.coordX !== undefined ? s.coordX : s.x);
        if (isNaN(sLat) || isNaN(sLng)) return;
        s.lat = sLat;
        s.lng = sLng;
        s.y = sLat;
        s.x = sLng;
        s.desc = s.desc || s.descricao || `Parada ${s.cod}`;
        s.descricao = s.desc;
        const dist = calcDistanceMeters(lat, lng, sLat, sLng);
        s.dist = dist;
        if (walkingRadius <= 0 || dist <= walkingRadius + 40) {
          knownOriginStops.set(s.cod, s);
        }
      });

      // Retém as paradas acumuladas na tela para NUNCA sumirem durante o carregamento
      const stopsToRender = Array.from(knownOriginStops.values()).filter((s) => {
        if (walkingRadius <= 0) return true;
        return calcDistanceMeters(lat, lng, s.y, s.x) <= walkingRadius + 40;
      });

      // Só exibe paradas de rota calculada no layer stops quando usuário traçou rota (IR);
      // na navegação normal, o mapa exibe sempre até 10 paradas laranjas ao redor do centro da tela
      if (map && tripMatchesCalculated) {
        map.setStops(stopsToRender, Array.from(knownDestStops.values()), (stop) => selectStop(stop, false));
      }
    } catch (e) {
      logMsg("Erro fetchStopsForRegion: " + e.message);
    } finally {
      isFetching = false;
      if (btnRefresh) btnRefresh.classList.remove("spinning");
    }
  }

  const centerStopsPool = new Map();
  let lastCenterStopsCoords = null;
  async function fetchCenterStops(lat, lng, radius = 650) {
    if (!map) return;
    try {
      lastCenterStopsCoords = { lat, lng };
      const centerUrl = `${SIU_BASE}/V3/buscarParadasProximas/${lng}/${lat}/0/POA/retornoJSONH`;
      const data = await smartFetch(centerUrl, true);
      const rawList = data.stops || data.paradas || [];
      rawList.forEach((s) => {
        const sLat = parseFloat(s.lat !== undefined ? s.lat : s.coordY !== undefined ? s.coordY : s.y);
        const sLng = parseFloat(s.lng !== undefined ? s.lng : s.coordX !== undefined ? s.coordX : s.x);
        if (isNaN(sLat) || isNaN(sLng)) return;
        const dist = calcDistanceMeters(lat, lng, sLat, sLng);
        if (dist <= radius) {
          centerStopsPool.set(String(s.cod), {
            cod: s.cod,
            desc: s.desc || s.descricao || `Parada ${s.cod}`,
            descricao: s.descricao || s.desc || `Parada ${s.cod}`,
            x: sLng,
            y: sLat,
            dist
          });
        }
      });

      // Mantém pool enxuto de até 120 paradas recentes e seleciona as 10 mais próximas do centro atual
      const ranked = Array.from(centerStopsPool.values()).map((st) => ({
        ...st,
        dist: calcDistanceMeters(lat, lng, st.y, st.x)
      }));
      ranked.sort((a, b) => a.dist - b.dist);
      if (centerStopsPool.size > 120) {
        centerStopsPool.clear();
        ranked.slice(0, 80).forEach((st) => centerStopsPool.set(String(st.cod), st));
      }
      map.setCenterStops(ranked.slice(0, 10), (stop) => selectStop(stop, false));
    } catch (e) {
      logMsg("Erro ao buscar paradas no centro da tela: " + e.message);
    }
  }

  function handleCenterExploration(center) {
    if (!center || !center.lat || !center.lng || !map) return;
    if (map.getZoom() < 15) {
      if (map.centerStops && map.centerStops.length > 0) {
        map.setCenterStops([]);
      }
      return;
    }
    // Atualiza imediatamente com as 10 mais próximas já em cache para evitar piscada ao mover o mapa
    if (centerStopsPool.size > 0) {
      const cached = Array.from(centerStopsPool.values())
        .map((st) => ({ ...st, dist: calcDistanceMeters(center.lat, center.lng, st.y, st.x) }))
        .filter((st) => st.dist <= 900)
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 10);
      if (cached.length > 0) {
        map.setCenterStops(cached, (stop) => selectStop(stop, false));
      }
    }
    fetchCenterStops(center.lat, center.lng, 650);
  }

  window.setStopAsOrigin = function (cod, lat, lng, desc) {
    originCoords = { lat: parseFloat(lat), lng: parseFloat(lng) };
    originLabel = (desc || `Parada ${cod}`).split("-")[0].trim();
    originMode = "stop";
    forcedOriginStop = { cod, lat: originCoords.lat, lng: originCoords.lng, desc: originLabel };
    updateRouteUI();
    triggerDataRefresh();
    showToast(`📍 Origem definida: ${originLabel}`);
    if (map) {
      map.setUserLocation(originCoords.lat, originCoords.lng);
      map.setCenterStops([]);
    }
    expandPanel();
  };

  window.setStopAsDest = function (cod, lat, lng, desc) {
    destCoords = { lat: parseFloat(lat), lng: parseFloat(lng) };
    destLabel = (desc || `Parada ${cod}`).split("-")[0].trim();
    destMode = "stop";
    forcedDestStop = { cod, lat: destCoords.lat, lng: destCoords.lng, desc: destLabel };
    updateRouteUI();
    triggerDataRefresh();
    showToast(`🏁 Destino definido: ${destLabel}`);
    if (map) {
      map.setHomeLocation(destCoords.lat, destCoords.lng, walkingRadius);
      map.setCenterStops([]);
    }
    expandPanel();
  };

  window.traceIntegratedMultimodalRoute = async function () {
    let feederIti = null;
    let feederCode = "5106";
    let feederName = "Mathias Velho / Açucena";

    if (currentMatches && currentMatches.length > 0) {
      const match =
        currentMatches.find(
          (m) =>
            (m.sgLin || "").includes("5106") ||
            (m.sgLin || "").includes("5103") ||
            (m.sgLin || "").includes("TM2") ||
            (m.sgLin || "").includes("5104")
        ) || currentMatches[0];

      if (match && match.codItinerario) {
        feederIti = match.codItinerario;
        feederCode = match.sgLin || "Alimentador";
        feederName = match.apelidoLinha || "Mathias Velho";
      }
    }

    if (feederIti && typeof window.toggleRoute === "function") {
      if (!activeRoutes.has(parseInt(feederIti, 10))) {
        await window.toggleRoute(feederIti, feederCode, feederName);
      }
    }

    if (map) {
      map.setView(-29.96, -51.19, 12);
    }
    showToast("⚡ Rota Integrada: Ônibus Local + Metrô Trensurb Sul (18 min sem trânsito)!");
  };

  const routeVehiclesMap = new Map();
  let lastBusesAroundList = [];
  const vehiclePositionHistory = new Map();

  function calculateBearing(lat1, lon1, lat2, lon2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const toDeg = (r) => (r * 180) / Math.PI;
    const phi1 = toRad(lat1);
    const phi2 = toRad(lat2);
    const deltaLambda = toRad(lon2 - lon1);
    const y = Math.sin(deltaLambda) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
    const theta = Math.atan2(y, x);
    return Math.round((toDeg(theta) + 360) % 360);
  }

  function getRouteHeadingForBus(lat, lng, routePoints) {
    if (!routePoints || routePoints.length < 2) return null;
    let bestIdx = 0;
    let minDist = Infinity;
    for (let i = 0; i < routePoints.length - 1; i++) {
      const p = routePoints[i];
      const d = calcDistanceMeters(lat, lng, p.lat, p.lng);
      if (d < minDist) {
        minDist = d;
        bestIdx = i;
      }
    }
    const p1 = routePoints[bestIdx];
    const p2 = routePoints[Math.min(bestIdx + 1, routePoints.length - 1)];
    return calculateBearing(p1.lat, p1.lng, p2.lat, p2.lng);
  }

  function enrichVehicleWithHeading(v, codIti = null) {
    const vLat = parseFloat(v.lat);
    const vLng = parseFloat(v.long !== undefined ? v.long : v.lng);
    if (isNaN(vLat) || isNaN(vLng)) return v;

    const id = v.numVeicGestor || v.veiculo || v.prefixo || `${vLat}_${vLng}`;
    const prev = vehiclePositionHistory.get(id);

    let heading = null;
    if (prev) {
      const dist = calcDistanceMeters(prev.lat, prev.lng, vLat, vLng);
      if (dist >= 4) {
        heading = calculateBearing(prev.lat, prev.lng, vLat, vLng);
      } else {
        heading = prev.heading;
      }
    }

    if (heading === null && v.direcao !== undefined && v.direcao !== null && !isNaN(v.direcao)) {
      const dirNum = parseInt(v.direcao, 10);
      if (dirNum >= 1 && dirNum <= 8) {
        heading = (dirNum - 1) * 45;
      } else if (dirNum >= 0 && dirNum <= 7) {
        heading = dirNum * 45;
      } else if (dirNum > 8 && dirNum <= 360) {
        heading = dirNum;
      }
    }

    if (heading === null) {
      const targetIti = codIti || v.codIti;
      if (targetIti && activeRoutes.has(targetIti)) {
        heading = getRouteHeadingForBus(vLat, vLng, activeRoutes.get(targetIti).points);
      }
    }

    v.heading = heading;
    vehiclePositionHistory.set(id, { lat: vLat, lng: vLng, heading });
    return v;
  }

  function updateRouteStopsWithEtas() {
    if (!map) return;
    if (activeRoutes.size === 0) {
      map.setRouteStops([]);
      return;
    }

    // Apenas exibe as paradas da linha ao dar zoom (zoom >= 15)
    if (map.getZoom() < 15) {
      map.setRouteStops([]);
      return;
    }

    const seenStops = new Map();

    for (const [codIti, r] of activeRoutes.entries()) {
      const stops = r.stops || [];
      if (stops.length === 0) continue;
      const veics = routeVehiclesMap.get(codIti) || [];

      // Distâncias cumulativas ao longo das paradas
      const cumDists = [0];
      for (let i = 1; i < stops.length; i++) {
        cumDists[i] = cumDists[i - 1] + calcDistanceMeters(stops[i - 1].y, stops[i - 1].x, stops[i].y, stops[i].x);
      }

      stops.forEach((s, sIdx) => {
        const sLat = parseFloat(s.y !== undefined ? s.y : s.lat);
        const sLng = parseFloat(s.x !== undefined ? s.x : s.lng);
        let minEtaMins = null;

        veics.forEach((v) => {
          const vLat = parseFloat(v.lat);
          const vLng = parseFloat(v.long !== undefined ? v.long : v.lng);
          if (isNaN(vLat) || isNaN(vLng)) return;

          const directDist = calcDistanceMeters(vLat, vLng, sLat, sLng);

          // 1. Proximidade Física Direta (Se o ônibus estiver a menos de 1.4 km da parada)
          if (directDist <= 250) {
            const eta = 1;
            if (minEtaMins === null || eta < minEtaMins) minEtaMins = eta;
            return;
          } else if (directDist <= 550) {
            const eta = 2;
            if (minEtaMins === null || eta < minEtaMins) minEtaMins = eta;
            return;
          } else if (directDist <= 950) {
            const eta = 3;
            if (minEtaMins === null || eta < minEtaMins) minEtaMins = eta;
            return;
          } else if (directDist <= 1400) {
            const eta = 4;
            if (minEtaMins === null || eta < minEtaMins) minEtaMins = eta;
            return;
          }

          // 2. Ao longo das paradas do itinerário
          let vClosestIdx = 0;
          let vMinDist = Infinity;
          stops.forEach((st, idx) => {
            const d = calcDistanceMeters(vLat, vLng, st.y, st.x);
            if (d < vMinDist) {
              vMinDist = d;
              vClosestIdx = idx;
            }
          });

          const isReverseDirection = Boolean(r.reverseFlow);
          let stopsAhead = 0;
          let distAlong = 0;

          if (!isReverseDirection && sIdx >= vClosestIdx) {
            stopsAhead = sIdx - vClosestIdx;
            distAlong = (cumDists[sIdx] - cumDists[vClosestIdx]) + vMinDist;
          } else if (isReverseDirection && sIdx <= vClosestIdx) {
            stopsAhead = vClosestIdx - sIdx;
            distAlong = (cumDists[vClosestIdx] - cumDists[sIdx]) + vMinDist;
          } else if (directDist <= 2400) {
            distAlong = directDist * 1.35;
            stopsAhead = Math.abs(sIdx - vClosestIdx);
          } else {
            return;
          }

          const eta = Math.max(1, Math.round(distAlong / 400 + stopsAhead * 0.4));
          if (minEtaMins === null || eta < minEtaMins) {
            minEtaMins = eta;
          }
        });

        const lineBadge = {
          lineCode: r.lineCode,
          color: r.color,
          etaMins: minEtaMins
        };

        const existing = seenStops.get(s.cod);
        if (!existing) {
          seenStops.set(s.cod, {
            cod: s.cod,
            lat: sLat,
            lng: sLng,
            desc: s.desc || `Parada ${s.cod}`,
            lines: [lineBadge],
            routeColor: r.color
          });
        } else {
          existing.lines.push(lineBadge);
        }
      });
    }

    map.setRouteStops([...seenStops.values()], (stop) => selectStop(stop, false));
  }

  // --- MEMÓRIA PERSISTENTE DE ÔNIBUS (Zero piscada / Nunca desaparecem) ---
  const persistentVehicleStore = new Map();
  const itineraryPointsCache = new Map();

  function recordVehiclesInPersistentStore(veicsList) {
    if (!veicsList || !Array.isArray(veicsList)) return;
    const now = Date.now();
    for (const v of veicsList) {
      const vLat = parseFloat(v.lat);
      const vLng = parseFloat(v.long !== undefined ? v.long : v.lng);
      if (isNaN(vLat) || isNaN(vLng)) continue;

      const id = v.numVeicGestor || v.veiculo || v.prefixo || `${vLat}_${vLng}`;
      const existing = persistentVehicleStore.get(id);
      if (existing) {
        const movedM = calcDistanceMeters(existing.lat, existing.long, vLat, vLng);
        if (movedM >= 12) {
          existing.lastMovedAt = now;
        }
        existing.lat = vLat;
        existing.long = vLng;
        existing.vel = v.vel !== undefined ? v.vel : existing.vel;
        if (v.heading !== null && v.heading !== undefined) existing.heading = v.heading;
        if (v.direcao !== undefined) existing.direcao = v.direcao;
        if (v.codIti) existing.codIti = v.codIti;
        if (v.descricao) existing.descricao = v.descricao;
        if (v.sgLin) existing.sgLin = v.sgLin;
        existing.lastSeen = now;
      } else {
        persistentVehicleStore.set(id, { ...v, lat: vLat, long: vLng, lastSeen: now, lastMovedAt: now });
      }
    }

    // Limpa veículos que não transmitem sinal há mais de 12 minutos
    for (const [id, v] of persistentVehicleStore.entries()) {
      if (now - (v.lastSeen || 0) > 12 * 60 * 1000) {
        persistentVehicleStore.delete(id);
      }
    }
  }

  function getVehicleSignalBadgeHtml(veicOrId, forecastPrevText = "") {
    if (String(forecastPrevText || "").toUpperCase().includes("SAÍDA")) {
      return `<span class="gps-fresh-badge stale">🕒 Tabela</span>`;
    }
    const id = typeof veicOrId === "string"
      ? veicOrId
      : (veicOrId && (veicOrId.numVeicGestor || veicOrId.veiculo || veicOrId.prefixo));
    const stored = id ? persistentVehicleStore.get(id) : null;
    const ref = stored || (typeof veicOrId === "object" ? veicOrId : null);
    if (!ref || !ref.lastSeen) {
      return id ? `<span class="gps-fresh-badge live">● GPS ao vivo</span>` : "";
    }
    const now = Date.now();
    const ageMin = Math.floor((now - ref.lastSeen) / 60000);
    const stillMin = Math.floor((now - (ref.lastMovedAt || ref.lastSeen)) / 60000);
    const worst = Math.max(ageMin, stillMin);
    if (ageMin <= 1 && stillMin <= 3) {
      return `<span class="gps-fresh-badge live">● GPS ao vivo</span>`;
    }
    if (worst <= 6) {
      return `<span class="gps-fresh-badge warm">● Sinal há ${Math.max(1, worst)}m</span>`;
    }
    return `<span class="gps-fresh-badge stale">● Parado há ${worst}m</span>`;
  }

  async function fetchBusesForIti(codIti) {
    codIti = parseInt(codIti, 10);
    if (!codIti) return;
    try {
      const vUrl = `${SIU_BASE}/V3/retornaVeiculosMapa/${codIti}/0/POA/retornoJSONVeiculos`;
      const vRes = await smartFetch(vUrl, true);
      const list = (vRes.veiculos || []).map((v) => enrichVehicleWithHeading({ ...v, codIti }, codIti));
      routeVehiclesMap.set(codIti, list);
      recordVehiclesInPersistentStore(list);
      mergeAndRenderVehicles();
      updateRouteStopsWithEtas();
      logMsg(`Frota da linha ${codIti}: ${list.length} veículos carregados.`);
    } catch (e) {
      logMsg(`Erro fetchBusesForIti (${codIti}): ${e.message}`);
    }
  }

  function mergeAndRenderVehicles() {
    let combined = [];

    const favs = getFavorites();
    const favCodes = new Set((favs.lines || []).map((l) => String(l.code || "").toUpperCase()));
    const favItis = new Set((favs.lines || []).map((l) => String(l.codIti || "")));

    const tagVehicle = (v) => {
      const code = String(v.descricao || v.sgLin || v.lineCode || "").toUpperCase();
      const isFavLine = favCodes.has(code) || favItis.has(String(v.codIti));
      const isTracked = activeRoutes.has(v.codIti) || activeRoutes.has(parseInt(v.codIti, 10));
      v.isSaved = isFavLine || Boolean(v.isSaved);
      v._isTracked = isTracked || Boolean(v._isTracked);
      return v;
    };

    // Sincroniza seleção de ônibus e linha com o mapa para destaque/dimming imediato
    if (map) {
      const selId = currentSelectedBus && currentSelectedBus.veic 
        ? (currentSelectedBus.veic.numVeicGestor || currentSelectedBus.veic.veic || null)
        : null;
      const selLine = currentSelectedBus ? currentSelectedBus.lineCode : null;
      map.selectedBusId = selId;
      map.selectedLineCode = selLine;
    }

    const seen = new Set();

    // 1. Ônibus das linhas ativamente traçadas pelo usuário
    for (const [iti, vList] of routeVehiclesMap.entries()) {
      if (activeRoutes.has(iti)) {
        for (const v of vList) {
          const id = v.numVeicGestor || `${v.lat}_${v.long}`;
          if (!seen.has(id)) {
            seen.add(id);
            combined.push(tagVehicle(v));
          }
        }
      }
    }

    // 2. Ônibus mantidos na memória persistente (nunca desaparecem enquanto estiverem operando)
    if (activeRoutes.size < 2) {
      for (const v of persistentVehicleStore.values()) {
        const id = v.numVeicGestor || `${v.lat}_${v.long}`;
        if (!seen.has(id)) {
          seen.add(id);
          combined.push(tagVehicle(v));
        }
      }
    }

    renderVehicles(combined);
  }

  async function fetchBusesAround(lat, lng) {
    try {
      const stopsUrl = `${SIU_BASE}/V3/buscarParadasProximas/${lng}/${lat}/0/POA/retornoJSONH`;
      const stopsData = await smartFetch(stopsUrl, true);
      const stops = (stopsData.paradas || []).slice(0, 7);

      const activeItis = new Set();
      const fcPromises = stops.map(async (st) => {
        try {
          const fcUrl = `${SIU_BASE}/V3/buscarPrevisoes/${st.cod}/false/0/POA/retornoJSON`;
          const fcRes = await smartFetch(fcUrl, true);
          (fcRes.previsoes || []).forEach((p) => {
            if (p.codItinerario) activeItis.add(p.codItinerario);
          });
        } catch (e) {}
      });
      await Promise.all(fcPromises);

      const allVeics = [];
      const seenVeics = new Set();
      const vPromises = [...activeItis].slice(0, 12).map(async (iti) => {
        try {
          const vUrl = `${SIU_BASE}/V3/retornaVeiculosMapa/${iti}/0/POA/retornoJSONVeiculos`;
          const vRes = await smartFetch(vUrl, true);
          (vRes.veiculos || []).forEach((v) => {
            const vid = v.numVeicGestor || `${v.lat}_${v.long}`;
            if (!seenVeics.has(vid)) {
              seenVeics.add(vid);
              allVeics.push(enrichVehicleWithHeading({ ...v, codIti: iti }, iti));
            }
          });
        } catch (e) {}
      });
      await Promise.all(vPromises);

      lastBusesAroundList = allVeics;
      recordVehiclesInPersistentStore(allVeics);
      mergeAndRenderVehicles();
    } catch (err) {
      logMsg("Erro fetchBusesAround: " + err.message);
    }
  }

  const expandedLineItis = new Set();
  let lastCombinedVehicles = [];

  function renderTabBusFleet(combinedVehicles = lastCombinedVehicles) {
    if (combinedVehicles && combinedVehicles.length > 0) {
      lastCombinedVehicles = combinedVehicles;
    }
    const trackedListEl = document.getElementById("tracked-lines-list");
    const nearbyListEl = document.getElementById("nearby-buses-list");

    // 1. Linhas com Traçado Ativo no Mapa (Com expansão e drill-down em cada veículo)
    if (trackedListEl) {
      if (activeRoutes.size === 0) {
        trackedListEl.innerHTML = `
          <div class="empty-state" style="padding:10px;">
            <p style="font-size:0.75rem;">Nenhuma linha traçada no momento.<br>Toque em <b>+ Traçar</b> em qualquer linha para desenhar sua rota no mapa.</p>
          </div>
        `;
      } else {
        trackedListEl.innerHTML = "";
        activeRoutes.forEach((r) => {
          const style = ROUTE_STYLES[r.styleIndex] || ROUTE_STYLES[0];
          const veics = routeVehiclesMap.get(r.codIti) || [];
          const isExpanded = expandedLineItis.has(r.codIti);

          const card = document.createElement("div");
          card.className = "tracked-line-card";
          card.style.borderLeft = `4px solid ${style.color}`;

          let vehiclesRowsHtml = "";
          if (isExpanded) {
            if (veics.length === 0) {
              vehiclesRowsHtml = `
                <div class="tracked-line-vehicles-list">
                  <div style="font-size:0.72rem;color:#94a3b8;padding:6px 0;">Buscando ônibus com GPS ativo desta linha...</div>
                </div>
              `;
            } else {
              vehiclesRowsHtml = `
                <div class="tracked-line-vehicles-list">
                  <div style="font-size:0.68rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;margin:2px 0 4px 0;">
                    Ônibus em Circulação nesta Linha (${veics.length}):
                  </div>
                  ${veics
                    .map((v) => {
                      const vNum = v.numVeicGestor || v.veiculo || v.prefixo || "GPS";
                      const spd = v.velocidade ? `${v.velocidade} km/h` : "GPS Ativo";
                      return `
                      <div class="tracked-vehicle-row" data-veic-num="${vNum}" data-iti="${r.codIti}">
                        <div style="display:flex;align-items:center;gap:6px;">
                          <span style="font-size:1rem;">🚌</span>
                          <div>
                            <span style="font-weight:700;font-size:0.8rem;color:#fff;">Veículo ${vNum}</span>
                            <div style="font-size:0.68rem;color:#94a3b8;">${spd}</div>
                          </div>
                        </div>
                        <button class="btn-small" style="font-size:0.7rem;padding:3px 8px;background:#2563eb;color:#fff;">
                          🔍 Ver Detalhes
                        </button>
                      </div>
                    `;
                    })
                    .join("")}
                </div>
              `;
            }
          }

          card.innerHTML = `
            <div class="tracked-line-header">
              <div style="flex:1;">
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="bus-badge" style="background:${style.color};color:#fff;font-size:0.75rem;">${r.lineCode}</span>
                  <span style="font-weight:700;font-size:0.82rem;color:#fff;">${r.lineName || `Itinerário ${r.codIti}`}</span>
                </div>
                <div style="font-size:0.7rem;color:#94a3b8;margin-top:3px;">
                  🚌 <b>${veics.length}</b> ônibus em tempo real • <span style="color:${style.color};">${style.name} (${style.label})</span>
                </div>
              </div>
              <div style="display:flex;gap:6px;align-items:center;">
                <span style="font-size:0.75rem;color:#94a3b8;margin-right:2px;">${isExpanded ? "▲" : "▼"}</span>
                <button class="btn-trace active" style="font-size:0.72rem;padding:4px 8px;" onclick="event.stopPropagation(); window.toggleRoute(${r.codIti}, '${r.lineCode}', '${(r.lineName || "").replace(/'/g, "\\'")}')">
                  ✕ Remover
                </button>
              </div>
            </div>
            ${vehiclesRowsHtml}
          `;

          // Clique no header expande/recolhe a linha
          card.querySelector(".tracked-line-header").onclick = (e) => {
            if (e.target.closest(".btn-trace")) return;
            if (expandedLineItis.has(r.codIti)) {
              expandedLineItis.delete(r.codIti);
            } else {
              expandedLineItis.add(r.codIti);
              if (map && r.points && r.points.length > 0) {
                map.fitBounds(r.points);
                showToast(`Focado na linha ${r.lineCode}`);
              }
            }
            renderTabBusFleet();
          };

          // Clique em um veículo específico da linha
          card.querySelectorAll(".tracked-vehicle-row").forEach((row) => {
            row.onclick = (e) => {
              e.stopPropagation();
              const vNum = row.getAttribute("data-veic-num");
              const targetV = veics.find((v) => (v.numVeicGestor || v.veiculo || v.prefixo || "GPS") == vNum);
              if (targetV) {
                selectBus(targetV, r.codIti);
                if (map && targetV.lat && targetV.long) {
                  map.setView(parseFloat(targetV.lat), parseFloat(targetV.long), 16);
                }
                const bdc = document.getElementById("bus-details-content");
                if (bdc) {
                  bdc.style.display = "block";
                  bdc.scrollIntoView({ behavior: "smooth" });
                }
              }
            };
          });

          trackedListEl.appendChild(card);
        });
      }
    }

    // 2. Ônibus em Circulação ao Redor
    if (nearbyListEl) {
      if (activeRoutes.size >= 2) {
        nearbyListEl.innerHTML = `
          <div class="empty-state" style="padding:10px;">
            <p style="font-size:0.75rem;">Foco exclusivo ativado: exibindo apenas a frota das <b>${activeRoutes.size} linhas traçadas</b>.</p>
          </div>
        `;
      } else if (!combinedVehicles || combinedVehicles.length === 0) {
        nearbyListEl.innerHTML = `
          <div class="empty-state" style="padding:10px;">
            <p style="font-size:0.75rem;">Nenhum ônibus em circulação direta no momento.</p>
          </div>
        `;
      } else {
        nearbyListEl.innerHTML = "";
        combinedVehicles.slice(0, 20).forEach((v) => {
          const codItiNum = parseInt(v.codIti, 10);
          const isTracked = codItiNum && activeRoutes.has(codItiNum);
          const lineCode = v.sgLin || (v.descricao || "").split("-")[0].trim() || "Linha";
          const lineDesc = v.descricao || v.apelidoLinha || `Veículo ${v.numVeicGestor || v.veiculo || "GPS"}`;
          const vNum = v.numVeicGestor || v.veiculo || v.prefixo || "GPS";

          const card = document.createElement("div");
          card.className = "fav-card";
          card.innerHTML = `
            <div class="fav-card-left" style="flex:1;cursor:pointer;">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="bus-badge" style="font-size:0.72rem;">${lineCode}</span>
                <span style="font-weight:700;font-size:0.8rem;color:#fff;">${lineDesc}</span>
              </div>
              <div style="font-size:0.68rem;color:#94a3b8;margin-top:2px;">
                Veículo: <b>${vNum}</b> ${isTracked ? '• <span style="color:#10b981;font-weight:bold;">Traçado no Mapa</span>' : ""}
              </div>
            </div>
            <div>
              ${
                codItiNum
                  ? `<button class="btn-trace ${isTracked ? "active" : ""}" style="font-size:0.72rem;padding:4px 8px;" onclick="window.toggleRoute(${codItiNum}, '${lineCode}', '${lineDesc.replace(/'/g, "\\'")}')">
                      ${isTracked ? "✕ Remover" : "+ Traçar"}
                     </button>`
                  : ""
              }
            </div>
          `;
          card.querySelector(".fav-card-left").onclick = () => {
            selectBus(v, v.codIti);
            if (map && v.lat && v.long) {
              map.setView(parseFloat(v.lat), parseFloat(v.long), 16);
            }
          };
          nearbyListEl.appendChild(card);
        });
      }
    }
  }

  function renderVehicles(vehiclesListOrMap) {
    let veicArray = [];
    if (Array.isArray(vehiclesListOrMap)) {
      veicArray = vehiclesListOrMap;
    } else if (vehiclesListOrMap && typeof vehiclesListOrMap === "object") {
      Object.keys(vehiclesListOrMap).forEach((iti) => {
        const list = vehiclesListOrMap[iti] || [];
        list.forEach((v) => veicArray.push({ ...v, codIti: iti }));
      });
    }

    if (map) {
      map.setVehicles(veicArray, (v, codIti) => selectBus(v, codIti));
    }

    renderTabBusFleet(veicArray);

    if (activeBusesCount) {
      if (activeRoutes.size >= 2) {
        activeBusesCount.innerHTML = `🚌 <b>${veicArray.length} ônibus</b> (${activeRoutes.size} linhas traçadas)`;
        activeBusesCount.style.borderColor = "#38bdf8";
      } else if (veicArray.length > 0) {
        activeBusesCount.innerHTML = `🚌 <b>${veicArray.length} ônibus</b> ao redor`;
        activeBusesCount.style.borderColor = "#10b981";
      } else {
        const hr = new Date().getHours();
        if (hr >= 23 || hr < 5) {
          activeBusesCount.innerHTML = `🌙 Frota em recolhimento (Noturno)`;
        } else {
          activeBusesCount.innerHTML = `🚌 0 ônibus ao redor`;
        }
      }
    }
  }

  // --- TAB 2: Stop Selection ---
  let selectedLineAtStopCode = null;
  let lastStopForecasts = [];

  function parseStopDirection(desc, forecasts = []) {
    const raw = String(desc || "").trim();
    const parts = raw.split("-");
    const suffix = parts.length > 1 ? parts[parts.length - 1].trim().toUpperCase() : "";
    const dirMap = {
      "N": "Sentido Norte (Bairro / Vale)",
      "S": "Sentido Sul (Centro / POA)",
      "L": "Sentido Leste",
      "O": "Sentido Oeste",
      "NO": "Sentido Noroeste",
      "NE": "Sentido Nordeste",
      "SO": "Sentido Sudoeste",
      "SE": "Sentido Sudeste",
      "NS": "Sentido Norte-Sul",
      "SN": "Sentido Sul-Norte",
      "CB": "Sentido Centro ➔ Bairro",
      "BC": "Sentido Bairro ➔ Centro",
      "C/B": "Sentido Centro ➔ Bairro",
      "B/C": "Sentido Bairro ➔ Centro"
    };
    if (dirMap[suffix]) return dirMap[suffix];
    if (suffix && suffix.length >= 2) return `Sentido ${suffix}`;
    if (forecasts && forecasts.length > 0 && forecasts[0].apelidoLinha) {
      return `Sentido: ${forecasts[0].apelidoLinha}`;
    }
    return "Sentido da via / Parada local";
  }

  function parseForecastMinutes(prevStr) {
    const s = String(prevStr || "").trim().toUpperCase();
    if (!s) return 9999;
    if (s.includes("CHEGANDO") || s.includes("AGORA") || s.includes("IMEDIATO")) return 0;
    const saMatch = s.match(/(\d{1,2}):(\d{2})/);
    if (saMatch) {
      const h = parseInt(saMatch[1], 10);
      const m = parseInt(saMatch[2], 10);
      const now = new Date();
      let targetMins = h * 60 + m;
      const nowMins = now.getHours() * 60 + now.getMinutes();
      if (targetMins < nowMins - 15) targetMins += 1440;
      return Math.max(0, targetMins - nowMins);
    }
    const numMatch = s.match(/(\d+)/);
    if (numMatch) return parseInt(numMatch[1], 10);
    return 9999;
  }

  function normLineCode(code) {
    return String(code || "").replace(/^0+/, "").trim().toUpperCase();
  }

  async function resolveItineraryForStopLine(lineCode, codLinha, knownIti, stopCod) {
    if (knownIti) return parseInt(knownIti, 10);
    const clean = normLineCode(lineCode);
    const candidates = [];

    if (codLinha) {
      try {
        const subUrl = `${SIU_BASE}/V3/retornaSublinhasDaLinha/${codLinha}/0/POA/retornoSublinhasJSON`;
        const subData = await smartFetch(subUrl, true);
        (subData.subLinhas || []).forEach((sl) => {
          if (sl.codItinerario) candidates.push(parseInt(sl.codItinerario, 10));
        });
      } catch (e) {}
    }

    const pair = CANOAS_LINE_PAIRS[clean] || CANOAS_LINE_PAIRS["0" + clean];
    if (pair) {
      pair.forEach((iti) => {
        if (!candidates.includes(iti)) candidates.push(iti);
      });
    }

    // Verifica qual dos itinerários realmente passa por esta parada
    if (candidates.length > 1 && stopCod) {
      for (const iti of candidates) {
        try {
          const ptsUrl = `${SIU_BASE}/buscarParadasPorItiComCoordenadas/${iti}/0/retornoJSONPontosItinerario`;
          const ptsData = await smartFetch(ptsUrl, true);
          const hasStop = (ptsData.paradas || []).some((p) => String(p.cod) === String(stopCod));
          if (hasStop) return iti;
        } catch (e) {}
      }
    }

    return candidates[0] || null;
  }

  async function selectLineAtStop({ lineCode, lineName, codLinha, codIti, forecast }, stop) {
    if (!stop) return;
    const cleanCode = normLineCode(lineCode);
    selectedLineAtStopCode = cleanCode;

    document.querySelectorAll("#stop-lines-wrap .line-badge-item").forEach((el) => {
      el.classList.toggle("selected-line", el.dataset.normCode === cleanCode);
    });

    const bannerEl = document.getElementById("stop-selected-line-banner");
    if (bannerEl) {
      bannerEl.style.display = "block";
      bannerEl.innerHTML = `<div style="font-size:0.78rem;color:#93c5fd;">🔄 Traçando rota e calculando próximo ônibus da linha <b>${cleanCode || lineCode}</b>...</div>`;
    }

    const resolvedIti = await resolveItineraryForStopLine(lineCode, codLinha, codIti, stop.cod);

    if (resolvedIti) {
      const compIti = getCompanionItinerary(resolvedIti, lineCode);
      if (compIti && activeRoutes.has(compIti)) {
        removeRoute(compIti, true);
      }
      if (!activeRoutes.has(resolvedIti)) {
        await executeToggleRoute(resolvedIti, cleanCode || lineCode, lineName || "", "stop_select", false);
      } else {
        fetchBusesForIti(resolvedIti);
      }
      if (map) {
        map.setSelection(null, cleanCode || lineCode);
      }
    }

    // Calcula previsão do próximo ônibus dessa linha até esta parada
    const matchingForecast = forecast || lastStopForecasts.find((f) => normLineCode(f.sgLin) === cleanCode);
    let etaText = "";
    let subInfo = "";

    if (matchingForecast) {
      const mins = parseForecastMinutes(matchingForecast.prev);
      if (mins < 9999 && !String(matchingForecast.prev || "").toUpperCase().includes("SAÍDA")) {
        const etaDate = new Date(Date.now() + mins * 60000);
        etaText = `⏱️ Próximo ônibus: <b>${matchingForecast.prev}</b> (prev. ${etaDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`;
      } else {
        etaText = `⏱️ Próximo horário: <b>${matchingForecast.prev}</b>`;
      }
      subInfo = `Veículo: ${matchingForecast.numVeicGestor || "Monitoramento SIU"}`;
    } else if (resolvedIti) {
      try {
        const vUrl = `${SIU_BASE}/V3/retornaVeiculosMapa/${resolvedIti}/0/POA/retornoJSONVeiculos`;
        const vRes = await smartFetch(vUrl, true);
        const veics = vRes.veiculos || [];
        const sLat = parseFloat(stop.y !== undefined ? stop.y : stop.lat);
        const sLng = parseFloat(stop.x !== undefined ? stop.x : stop.lng);
        if (veics.length > 0 && !isNaN(sLat) && !isNaN(sLng)) {
          let bestDist = Infinity;
          let bestVeic = null;
          veics.forEach((v) => {
            const d = calcDistanceMeters(parseFloat(v.lat), parseFloat(v.long !== undefined ? v.long : v.lng), sLat, sLng);
            if (d < bestDist) {
              bestDist = d;
              bestVeic = v;
            }
          });
          if (bestVeic) {
            const estMin = Math.max(1, Math.round(bestDist / 380));
            etaText = `🚌 Ônibus mais próximo em circulação: <b>~${estMin} min</b> (${(bestDist / 1000).toFixed(1)} km)`;
            subInfo = `Prefixo: ${bestVeic.numVeicGestor || "GPS Ativo"}`;
          }
        }
      } catch (e) {}
    }

    if (!etaText) {
      etaText = "🌙 Sem ônibus com GPS ativo no trajeto agora";
    }

    const rObj = resolvedIti ? activeRoutes.get(resolvedIti) : null;
    const dirLabel = rObj && rObj.directionLabel ? rObj.directionLabel : parseStopDirection(stop.desc, matchingForecast ? [matchingForecast] : []);

    if (bannerEl) {
      bannerEl.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div>
            <div style="font-size:0.86rem;font-weight:800;color:#ffffff;">🚌 Linha ${cleanCode || lineCode}${lineName ? " • " + lineName : ""}</div>
            <div style="font-size:0.72rem;color:#93c5fd;margin-top:2px;">🧭 ${dirLabel}</div>
          </div>
          <div style="display:flex;gap:5px;flex-shrink:0;">
            <button class="btn-small" style="background:rgba(59,130,246,0.2);border:1px solid #3b82f6;color:#93c5fd;font-size:0.7rem;padding:4px 8px;" onclick="window.openLineSchedule('${cleanCode || lineCode}', '${(lineName || "").replace(/'/g, "")}')">🕒 Horários</button>
            ${resolvedIti ? `<button class="btn-small" style="background:rgba(239,68,68,0.2);border:1px solid #ef4444;color:#fca5a5;font-size:0.7rem;padding:4px 8px;" onclick="window.toggleRoute(${resolvedIti}, '${cleanCode || lineCode}', '${(lineName || "").replace(/'/g, "")}', true)">✕ Remover</button>` : ""}
          </div>
        </div>
        <div style="margin-top:7px;padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.75);font-size:0.78rem;color:#34d399;">
          ${etaText}${subInfo ? ` <span style="color:#94a3b8;font-size:0.7rem;">(${subInfo})</span>` : ""}
        </div>
      `;
    }

    if (!resolvedIti) {
      showToast(`Linha ${cleanCode || lineCode} sem traçado disponível no momento.`);
    }
  }

  async function selectStop(stop, isDest) {
    currentSelectedStop = stop;
    selectedLineAtStopCode = null;
    if (map && typeof map.setSelectedStop === "function") {
      map.setSelectedStop(stop.cod);
    }
    switchTab("tab-stop", false);
    const shortStopTitle = stop.desc ? stop.desc.split("-")[0].trim() : `Parada ${stop.cod}`;
    updateMinimizedPill(`🚏 ${shortStopTitle} • toque para detalhes`);

    if (stopDetailsEmpty) stopDetailsEmpty.style.display = "none";
    if (stopDetailsContent) stopDetailsContent.style.display = "block";

    const bannerEl = document.getElementById("stop-selected-line-banner");
    if (bannerEl) bannerEl.style.display = "none";

    if (stopTitle) stopTitle.textContent = stop.desc ? stop.desc.split("-")[0].trim() : `Parada ${stop.cod}`;
    const walkText = stop.distance_to_dest_m ? `${stop.distance_to_dest_m}m a pé` : (stop.dist ? `${Math.round(stop.dist)}m do centro` : "");
    if (stopCode) {
      stopCode.innerHTML = `Código: <b>${stop.cod}</b>${walkText ? " • " + walkText : ""}`;
    }

    const dirBadge = document.getElementById("stop-direction-badge");
    if (dirBadge) {
      dirBadge.textContent = `🧭 ${parseStopDirection(stop.desc)}`;
    }

    updateFavStopButton();

    if (stopForecastsList) stopForecastsList.innerHTML = `<div class="empty-state"><p>Buscando ônibus na ordem de chegada...</p></div>`;
    if (stopLinesWrap) stopLinesWrap.innerHTML = `<div class="empty-state"><p>Carregando linhas que passam aqui...</p></div>`;

    try {
      const fallbackLines = `${SIU_BASE}/retornaLinhasQueAtendemParada/${stop.cod}/0/retornoJSON`;
      const fallbackPrev = `${SIU_BASE}/V3/buscarPrevisoes/${stop.cod}/false/0/POA/retornoJSON`;

      const [lData, fData] = await Promise.all([
        smartFetch(fallbackLines, true),
        smartFetch(fallbackPrev, true)
      ]);
      const rawLines = lData.linhas || [];
      const forecasts = (fData.previsoes || []).slice().sort((a, b) => parseForecastMinutes(a.prev) - parseForecastMinutes(b.prev));
      lastStopForecasts = forecasts;

      if (dirBadge) {
        dirBadge.textContent = `🧭 ${parseStopDirection(stop.desc, forecasts)}`;
      }

      // Mapa de previsões por código de linha normalizado (sem zeros à esquerda)
      const forecastByNorm = new Map();
      forecasts.forEach((f) => {
        const key = normLineCode(f.sgLin);
        if (!forecastByNorm.has(key)) {
          forecastByNorm.set(key, f);
        }
      });

      // Forecasts ordenados por chegada mais próxima primeiro
      if (forecasts.length === 0) {
        if (stopForecastsList) {
          stopForecastsList.innerHTML = `
            <div class="eta-night-notice">
              🌙 <b>Nenhum ônibus com GPS ativo detectado chegando agora</b><br>
              <small>Toque em qualquer linha abaixo para traçar a rota e verificar veículos ativos no itinerário:</small>
            </div>
          `;
        }
      } else if (stopForecastsList) {
        stopForecastsList.innerHTML = "";
        forecasts.forEach((f, idx) => {
          const cleanCode = normLineCode(f.sgLin);
          const isTracked = f.codItinerario && activeRoutes.has(parseInt(f.codItinerario, 10));
          const mins = parseForecastMinutes(f.prev);
          let etaClock = "";
          if (mins < 9999 && !String(f.prev || "").toUpperCase().includes("SAÍDA")) {
            const etaDate = new Date(Date.now() + mins * 60000);
            etaClock = `Prev. ${etaDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
          }

          const div = document.createElement("div");
          div.className = "eta-card-live";
          div.style.cursor = "pointer";
          div.innerHTML = `
            <div class="eta-header-row">
              <span class="eta-badge-live">${idx + 1}º • ⏱️ ${f.prev || "Em trânsito"}</span>
              ${etaClock ? `<span style="font-size:0.72rem;color:var(--text-muted);font-weight:600;">${etaClock}</span>` : ""}
            </div>
            <div style="font-weight:800;font-size:0.92rem;color:#ffffff;margin-top:2px;">
              ${cleanCode || f.sgLin || "LINHA"} - ${f.apelidoLinha || ""}
            </div>
            <div style="font-size:0.72rem;color:var(--text-muted);margin:4px 0 8px 0;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span>Veículo: <b style="color:var(--accent-light);">${f.numVeicGestor || "GPS Ao Vivo"}</b> • Parada <b>${stop.cod}</b></span>
              ${getVehicleSignalBadgeHtml(f.numVeicGestor || "", f.prev)}
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn-trace ${isTracked ? "active" : ""}" data-trace-iti="${f.codItinerario || ""}">
                ${isTracked ? "✕ Remover Traçado" : "🛣️ Traçar e Ver Tempo"}
              </button>
            </div>
          `;
          div.onclick = () => {
            selectLineAtStop({
              lineCode: f.sgLin || cleanCode,
              lineName: f.apelidoLinha || "",
              codLinha: null,
              codIti: f.codItinerario,
              forecast: f
            }, stop);
          };
          stopForecastsList.appendChild(div);
        });
      }

      // Ordena TODAS as linhas que passam aqui colocando primeiro as que chegam mais cedo
      const enrichedLines = rawLines.map((l) => {
        const num = l.num_linha || l.cod_linha;
        const clean = normLineCode(num);
        const fc = forecastByNorm.get(clean) || null;
        const etaMins = fc ? parseForecastMinutes(fc.prev) : 99999;
        return { l, num, clean, fc, etaMins };
      });
      enrichedLines.sort((a, b) => a.etaMins - b.etaMins || a.clean.localeCompare(b.clean));

      if (enrichedLines.length === 0) {
        if (stopLinesWrap) stopLinesWrap.innerHTML = `<div style="font-size:0.75rem;color:var(--text-muted)">Nenhuma linha registrada.</div>`;
      } else if (stopLinesWrap) {
        stopLinesWrap.innerHTML = "";
        enrichedLines.forEach(({ l, num, clean, fc }) => {
          const div = document.createElement("div");
          div.className = "line-badge-item" + (fc ? " has-eta" : "");
          div.dataset.normCode = clean;
          div.title = `${clean} - ${l.descricao || ""} (Toque para traçar rota e ver tempo)`;
          div.innerHTML = `
            <span class="line-badge-code">${clean || num}</span>
            <span class="line-badge-name">${l.descricao || ""}</span>
            ${fc ? `<span class="line-badge-eta">⏱️ ${fc.prev}</span>` : ""}
          `;
          div.onclick = () => {
            selectLineAtStop({
              lineCode: num,
              lineName: l.descricao || "",
              codLinha: l.cod_linha,
              codIti: fc ? fc.codItinerario : null,
              forecast: fc
            }, stop);
          };
          stopLinesWrap.appendChild(div);
        });
      }
    } catch (e) {
      if (stopForecastsList) stopForecastsList.innerHTML = `<div style="color:var(--danger)">Erro ao carregar dados.</div>`;
    }
  }

  if (btnFavStop) {
    btnFavStop.addEventListener("click", () => {
      if (currentSelectedStop) toggleFavoriteStop(currentSelectedStop);
    });
  }

  // --- TAB 3: Bus Selection & Upcoming Stops Timeline with ETA ---
  async function selectBus(veic, codIti) {
    codIti = parseInt(codIti, 10);
    enrichVehicleWithHeading(veic, codIti);

    currentSelectedBus = {
      veic,
      codIti,
      lineCode: veic.descricao || `Linha ${codIti}`
    };

    if (map) {
      map.setSelection(veic.numVeicGestor || veic.veic, veic.descricao || `Linha ${codIti}`);
    }

    // Auto-trace da rota deste ônibus no mapa (sem alterar zoom)
    if (codIti && !activeRoutes.has(codIti)) {
      // Se houver rota do sentido oposto traçada para a mesma linha, remove para exibir o traçado real deste ônibus
      const compIti = getCompanionItinerary(codIti, veic.descricao);
      if (compIti && activeRoutes.has(compIti)) {
        removeRoute(compIti, true);
      }
      window.toggleRoute(
        codIti,
        (veic.descricao || `Linha ${codIti}`).replace(/'/g, ""),
        `Ônibus ${veic.numVeicGestor || ""}`,
        true // fromBusClick = true
      );
    } else if (codIti && activeRoutes.has(codIti)) {
      // Ajusta ou inverte o sentido conforme a direção deste ônibus específico
      const route = activeRoutes.get(codIti);
      const vLat = parseFloat(veic.lat);
      const vLng = parseFloat(veic.long !== undefined ? veic.long : veic.lng);
      if (route && route.points && !isNaN(vLat) && !isNaN(vLng)) {
        const routeBearing = getRouteHeadingForBus(vLat, vLng, route.points);
        const busHeading = (veic.heading !== null && veic.heading !== undefined) ? veic.heading : null;
        if (routeBearing !== null && busHeading !== null) {
          let diff = Math.abs(busHeading - routeBearing);
          if (diff > 180) diff = 360 - diff;
          const isOpposite = diff > 90;
          if (route.reverseFlow !== isOpposite) {
            route.reverseFlow = isOpposite;
            if (map) map.renderSvg();
            updateActiveRoutesTray();
            updateRouteStopsWithEtas();
            showToast(`Sentido ajustado pelo Ônibus ${veic.numVeicGestor || ""}: ${isOpposite ? "Bairro ➔ Centro" : "Centro ➔ Bairro"}`);
          }
        }
      }
    }

    switchTab("tab-bus", false);
    updateMinimizedPill(`🚌 ${veic.descricao || `Ônibus ${veic.numVeicGestor || veic.veic || ""}`} • toque p/ detalhes`);

    if (busDetailsEmpty) busDetailsEmpty.style.display = "none";
    if (busDetailsContent) busDetailsContent.style.display = "block";

    let speedBadge = "Em trânsito";
    if (veic.vel) {
      const vVal = Math.round(parseFloat(veic.vel));
      if (vVal >= 35) speedBadge = `⚡ <span style="color:#10b981;font-weight:700;">${vVal} km/h (Fluindo)</span>`;
      else if (vVal >= 15) speedBadge = `⚡ <span style="color:#f59e0b;font-weight:700;">${vVal} km/h (Moderado)</span>`;
      else speedBadge = `⚡ <span style="color:#ef4444;font-weight:700;">${vVal} km/h (Lento)</span>`;
    }
    if (busCardTitle) busCardTitle.textContent = `Ônibus ${veic.numVeicGestor || veic.veic || "Prefixo"}`;
    if (busCardDesc) busCardDesc.innerHTML = `${veic.descricao || `Linha ${codIti}`} • ${speedBadge} ${getVehicleSignalBadgeHtml(veic)}`;

    updateFavLineButton();

    if (btnAlarmBus) {
      const busId = String(veic.numVeicGestor || veic.veic || "");
      const isAlarmed = activeTripAlarm && activeTripAlarm.type === "bus" && String(activeTripAlarm.busId) === busId;
      btnAlarmBus.classList.toggle("active", isAlarmed);
      btnAlarmBus.textContent = isAlarmed ? "🔕 Alarme Ligado" : "🔔 Avisar";
    }

    const isTracked = activeRoutes.has(codIti);
    const busCleanLine = normLineCode((veic.descricao || veic.sgLin || "").split(/[\s-]/)[0]);
    if (busTraceBtnSlot) {
      busTraceBtnSlot.innerHTML = `
        <div style="display:flex;gap:6px;">
          <button class="btn-trace ${isTracked ? "active" : ""}" style="flex:1;" data-trace-iti="${codIti}" onclick="window.toggleRoute(${codIti}, '${(veic.descricao || "").replace(/'/g, "")}', 'Ônibus ${veic.numVeicGestor || ""}', true)">
            ${isTracked ? "✕ Ocultar Traçado" : "+ Traçar Linha Completa"}
          </button>
          ${busCleanLine ? `<button class="btn-small" style="background:rgba(59,130,246,0.2);border-color:#3b82f6;color:#93c5fd;padding:6px 10px;white-space:nowrap;" onclick="window.openLineSchedule('${busCleanLine}', '${(veic.descricao || "").replace(/'/g, "")}')">🕒 Horários</button>` : ""}
        </div>
      `;
    }

    if (busStopsTimeline) {
      busStopsTimeline.innerHTML = `
        <div style="padding:14px;text-align:center;color:var(--accent-light);">
          <div class="spinning" style="display:inline-block;margin-bottom:6px;">🔄</div>
          <div>Calculando itinerário e previsão de chegada nas paradas...</div>
        </div>
      `;
    }

    try {
      const fallbackUrl = `${SIU_BASE}/buscarParadasPorItiComCoordenadas/${codIti}/0/retornoJSONPontosItinerario`;
      const data = await smartFetch(fallbackUrl, true);
      const stops = data.paradas || [];

      if (!stops || stops.length === 0) {
        if (busStopsTimeline) {
          busStopsTimeline.innerHTML = `<div class="empty-state"><p>Nenhuma parada cadastrada para esta linha.</p></div>`;
        }
        return;
      }

      const bLat = parseFloat(veic.lat);
      const bLng = parseFloat(veic.long);

      // Localizar a parada mais próxima da posição atual do ônibus
      let closestIdx = 0;
      let minDist = Infinity;
      stops.forEach((s, idx) => {
        const d = calcDistanceMeters(bLat, bLng, s.y, s.x);
        if (d < minDist) {
          minDist = d;
          closestIdx = idx;
        }
      });

      const upcomingStops = stops.slice(closestIdx);
      if (upcomingStops.length === 0) {
        if (busStopsTimeline) {
          busStopsTimeline.innerHTML = `<div class="empty-state"><p>Ônibus chegando ao ponto final da linha.</p></div>`;
        }
        return;
      }

      let timelineHtml = `<div class="timeline-stops-container">`;
      let cumDistMeters = minDist;

      upcomingStops.slice(0, 20).forEach((s, idx) => {
        if (idx > 0) {
          const prevStop = upcomingStops[idx - 1];
          cumDistMeters += calcDistanceMeters(prevStop.y, prevStop.x, s.y, s.x);
        }

        // Estimativa precisa: Proximidade física direta nas primeiras paradas
        let etaMins = 1;
        if (cumDistMeters <= 250) {
          etaMins = 1;
        } else if (cumDistMeters <= 550) {
          etaMins = 2;
        } else if (cumDistMeters <= 950) {
          etaMins = 3;
        } else if (cumDistMeters <= 1400) {
          etaMins = 4;
        } else {
          // Estimativa de velocidade média urbana (~350 m/min = 21 km/h) + 40s por parada
          etaMins = Math.max(1, Math.round(cumDistMeters / 350 + idx * 0.65));
        }
        const etaDate = new Date(Date.now() + etaMins * 60000);
        const etaTimeStr = etaDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        const distStr = cumDistMeters >= 1000 ? `${(cumDistMeters / 1000).toFixed(1)} km` : `${Math.round(cumDistMeters)}m`;
        const isNext = idx === 0;

        const cleanStopName = (s.desc ? s.desc.split("-")[0].trim() : `Parada ${s.cod}`).replace(/'/g, "");
        const isAlightTarget = activeTripAlarm && activeTripAlarm.type === "alighting" && String(activeTripAlarm.stopCod) === String(s.cod);
        timelineHtml += `
          <div class="timeline-stop-row ${isNext ? "is-next" : ""}" onclick="window.centerOnStop(${s.y}, ${s.x}, '${cleanStopName}')">
            <div class="timeline-stop-dot"></div>
            <div class="timeline-stop-info">
              <div class="timeline-stop-name">${cleanStopName}</div>
              <div class="timeline-stop-meta" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="timeline-stop-eta-pill ${etaMins <= 3 ? "near" : ""}">
                  ⏱️ ${etaMins} min (${distStr}) • ~${etaTimeStr}
                </span>
                <button class="btn-timeline-alight ${isAlightTarget ? "active" : ""}" onclick="event.stopPropagation(); window.setAlightingAlarm('${s.cod}', '${cleanStopName}', ${s.y}, ${s.x})">
                  ${isAlightTarget ? "🔕 Desembarque Ativo" : "🔔 Avisar Descer"}
                </button>
              </div>
            </div>
          </div>
        `;
      });

      if (upcomingStops.length > 20) {
        timelineHtml += `
          <div style="font-size:0.72rem;color:var(--accent-light);padding:8px 0 0 28px;">
            + mais ${upcomingStops.length - 20} paradas até o término da linha.
          </div>
        `;
      }
      timelineHtml += `</div>`;

      if (busStopsTimeline) busStopsTimeline.innerHTML = timelineHtml;
    } catch (e) {
      logMsg("Erro ao processar próximas paradas: " + e.message);
      if (busStopsTimeline) {
        busStopsTimeline.innerHTML = `<div class="empty-state"><p>Erro ao carregar próximas paradas da linha.</p></div>`;
      }
    }
  }

  window.centerOnStop = function(lat, lng, name) {
    if (map) {
      map.setView(lat, lng, 16);
      showToast(`🚏 ${name}`);
    }
  };

  if (btnFavLine) {
    btnFavLine.addEventListener("click", () => {
      if (currentSelectedBus) {
        toggleFavoriteLine(currentSelectedBus.lineCode, currentSelectedBus.lineCode, currentSelectedBus.codIti);
      }
    });
  }

  // --- Bottom Sheet & Tabs Switching ---
  function expandPanel() {
    if (!mainPanel || window.innerWidth >= 768) return;
    const maxHeight = Math.round(window.innerHeight * 0.50);
    mainPanel.style.height = `${maxHeight}px`;
    mainPanel.classList.remove("minimized");
    const hText = document.getElementById("panel-handle-text");
    if (hText) hText.innerHTML = `<span class="handle-icon">▼</span> <span class="handle-label">Recolher Aba</span>`;
    setTimeout(() => {
      if (map) map.resize();
    }, 260);
  }

  function updateMinimizedPill(text) {
    const pill = document.getElementById("panel-min-pill");
    if (!pill) return;
    pill.innerHTML = `<span>▲</span> <span>${text}</span>`;
  }

  function collapsePanel() {
    if (!mainPanel || window.innerWidth >= 768) return;
    mainPanel.style.height = "48px";
    mainPanel.classList.add("minimized");
    const hText = document.getElementById("panel-handle-text");
    if (hText) hText.innerHTML = `<span class="handle-icon">▲</span> <span class="handle-label">Expandir Linhas</span>`;
    setTimeout(() => {
      if (map) map.resize();
    }, 260);
  }

  function togglePanel() {
    if (!mainPanel || window.innerWidth >= 768) return;
    if (mainPanel.offsetHeight <= 70 || mainPanel.classList.contains("minimized")) {
      expandPanel();
    } else {
      collapsePanel();
    }
  }

  function switchTab(tabId, shouldExpand = false) {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));

    const btn = document.querySelector(`[data-tab="${tabId}"]`);
    const content = document.getElementById(tabId);
    if (btn) btn.classList.add("active");
    if (content) content.classList.add("active");

    if (tabId === "tab-favs") {
      renderFavoritesTab();
    }

    if (shouldExpand) {
      expandPanel();
    }
  }

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTab(btn.dataset.tab, true);
    });
  });

  // --- Multi-Route Overlay (Até 5 linhas simultâneas) ---
  const CANOAS_CENTER_LAT = -29.9189;
  const CANOAS_CENTER_LNG = -51.1804;
  let pendingRoutePrompt = null;

  // Mapa de Pares de Itinerários (Ida e Volta / Centro-Bairro e Bairro-Centro com ruas reais)
  const CANOAS_LINE_PAIRS = {
    "5103": [2442, 2432], // 2442: Centro ➔ Bairro | 2432: Bairro ➔ Centro
    "05103": [2442, 2432],
    "5106": [2476, 2486], // 2476: Centro ➔ Bairro | 2486: Bairro ➔ Centro
    "05106": [2476, 2486],
    "5000": [2478, 2457],
    "05000": [2478, 2457],
    "5001": [2471, 2473],
    "05001": [2471, 2473],
    "5104": [2998, 3050],
    "05104": [2998, 3050],
    "5110": [3040, 2470],
    "05110": [3040, 2470],
    "5112": [2469, 3149],
    "05112": [2469, 3149],
    "5131": [2966, 3138],
    "05131": [2966, 3138],
    "5200": [2485, 2433],
    "05200": [2485, 2433],
    "5201": [2453, 2482],
    "05201": [2453, 2482],
    "5222": [3166, 3121],
    "05222": [3166, 3121],
    "8100": [100, 99],
    "8200": [170, 171]
  };

  const ITI_COMPANION_MAP = new Map();
  for (const pair of Object.values(CANOAS_LINE_PAIRS)) {
    if (pair && pair.length >= 2) {
      ITI_COMPANION_MAP.set(pair[0], pair[1]);
      ITI_COMPANION_MAP.set(pair[1], pair[0]);
    }
  }

  function getCompanionItinerary(codIti, lineCode = null) {
    codIti = parseInt(codIti, 10);
    if (ITI_COMPANION_MAP.has(codIti)) return ITI_COMPANION_MAP.get(codIti);
    if (lineCode) {
      const cleanCode = String(lineCode).replace(/^0+/, "").trim();
      const pair = CANOAS_LINE_PAIRS[cleanCode] || CANOAS_LINE_PAIRS["0" + cleanCode];
      if (pair) {
        if (pair[0] === codIti) return pair[1];
        if (pair[1] === codIti) return pair[0];
        return pair[1];
      }
    }
    return null;
  }

  window.promptRouteDirection = function (codIti, lineCode, lineName) {
    const modal = document.getElementById("route-direction-modal");
    const titleEl = document.getElementById("route-direction-title");
    if (!modal) {
      executeToggleRoute(codIti, lineCode, lineName, "centro_to_bairro", false);
      return;
    }
    pendingRoutePrompt = { codIti, lineCode, lineName };
    if (titleEl) {
      titleEl.textContent = `Linha ${lineCode}${lineName ? " - " + lineName : ""}`;
    }
    modal.style.display = "flex";
  };

  const btnDirForward = document.getElementById("btn-dir-forward");
  const btnDirReverse = document.getElementById("btn-dir-reverse");
  const btnCloseRouteDir = document.getElementById("btn-close-route-direction");
  const routeDirModal = document.getElementById("route-direction-modal");

  if (btnDirForward) {
    btnDirForward.onclick = () => {
      if (routeDirModal) routeDirModal.style.display = "none";
      if (pendingRoutePrompt) {
        let { codIti, lineCode, lineName } = pendingRoutePrompt;
        pendingRoutePrompt = null;
        const cleanCode = String(lineCode).replace(/^0+/, "").trim();
        const pair = CANOAS_LINE_PAIRS[cleanCode] || CANOAS_LINE_PAIRS["0" + cleanCode];
        if (pair && pair[0]) codIti = pair[0];
        executeToggleRoute(codIti, lineCode, lineName, "centro_to_bairro", false);
      }
    };
  }

  if (btnDirReverse) {
    btnDirReverse.onclick = () => {
      if (routeDirModal) routeDirModal.style.display = "none";
      if (pendingRoutePrompt) {
        let { codIti, lineCode, lineName } = pendingRoutePrompt;
        pendingRoutePrompt = null;
        const cleanCode = String(lineCode).replace(/^0+/, "").trim();
        const pair = CANOAS_LINE_PAIRS[cleanCode] || CANOAS_LINE_PAIRS["0" + cleanCode];
        if (pair && pair[1]) codIti = pair[1];
        executeToggleRoute(codIti, lineCode, lineName, "bairro_to_centro", false);
      }
    };
  }

  if (btnCloseRouteDir) {
    btnCloseRouteDir.onclick = () => {
      if (routeDirModal) routeDirModal.style.display = "none";
      pendingRoutePrompt = null;
    };
  }

  if (routeDirModal) {
    routeDirModal.onclick = (e) => {
      if (e.target === routeDirModal) {
        routeDirModal.style.display = "none";
        pendingRoutePrompt = null;
      }
    };
  }

  window.reverseRouteFlow = async function (codIti) {
    codIti = parseInt(codIti, 10);
    const r = activeRoutes.get(codIti);
    if (!r) return;

    const compIti = getCompanionItinerary(codIti, r.lineCode);
    if (compIti && compIti !== codIti) {
      // Alterna para o traçado do sentido oposto real (ruas reais de volta)
      const curBus = currentSelectedBus;
      removeRoute(codIti, true);
      await executeToggleRoute(compIti, r.lineCode, r.lineName, "companion", false);
      if (curBus) {
        currentSelectedBus = curBus; // Preserva o ônibus selecionado
        if (map && curBus.veic) {
          map.setSelection(curBus.veic.numVeicGestor || curBus.veic.veic, curBus.lineCode);
        }
      }
      const newR = activeRoutes.get(compIti);
      const newDir = newR ? newR.directionLabel : "sentido oposto";
      showToast(`⇄ Traçado alternado: ${newDir}`);
      return;
    }

    // Fallback se não houver itinerário de volta registrado
    r.reverseFlow = !r.reverseFlow;
    if (map) map.renderSvg();
    updateActiveRoutesTray();
    updateRouteStopsWithEtas();
    showToast(`⇄ Sentido invertido: ${r.reverseFlow ? "Volta" : "Ida"}`);
  };

  window.toggleRoute = async function (codIti, lineCode, lineName, fromBusClick = false, forcedReverse = undefined) {
    codIti = parseInt(codIti, 10);
    if (!codIti) return;

    if (activeRoutes.has(codIti)) {
      removeRoute(codIti);
      return;
    }

    if (activeRoutes.size >= 5) {
      showToast("⚠️ Limite de 5 traçados atingido! Remova um para adicionar outro.");
      return;
    }

    if (!fromBusClick && forcedReverse === undefined) {
      window.promptRouteDirection(codIti, lineCode, lineName);
      return;
    }

    await executeToggleRoute(codIti, lineCode, lineName, forcedReverse !== undefined ? forcedReverse : false, fromBusClick);
  };

  async function executeToggleRoute(codIti, lineCode, lineName, targetDirection = "centro_to_bairro", fromBusClick = false) {
    codIti = parseInt(codIti, 10);
    if (!codIti) return;

    const usedStyleIndices = new Set([...activeRoutes.values()].map((r) => r.styleIndex));
    let styleIndex = 0;
    for (let i = 0; i < ROUTE_STYLES.length; i++) {
      if (!usedStyleIndices.has(i)) {
        styleIndex = i;
        break;
      }
    }

    const style = ROUTE_STYLES[styleIndex];
    showToast(`Carregando traçado da Linha ${lineCode} (${style.name})...`);

    try {
      const fallbackUrl = `${SIU_BASE}/V3/buscarItinerario/${codIti}/0/POA/retornoJSONItinerario`;
      const data = await smartFetch(fallbackUrl, true);
      const points = data.route || data.itinerarios || [];

      if (points.length === 0) {
        showToast("⚠️ Traçado não disponível.");
        return;
      }

      const formattedPoints = points.map((p) => ({
        lat: parseFloat(p.coordY),
        lng: parseFloat(p.coordX)
      }));

      // Determina geografia dos terminais (Centro vs Bairro)
      const pStart = formattedPoints[0];
      const pEnd = formattedPoints[formattedPoints.length - 1];
      const dStartCentro = Math.hypot(pStart.lat - CANOAS_CENTER_LAT, pStart.lng - CANOAS_CENTER_LNG);
      const dEndCentro = Math.hypot(pEnd.lat - CANOAS_CENTER_LAT, pEnd.lng - CANOAS_CENTER_LNG);
      const startIsCentro = dStartCentro < dEndCentro;
      const directionLabel = startIsCentro ? "Centro ➔ Bairro" : "Bairro ➔ Centro";

      let reverseFlow = false;
      if (fromBusClick && currentSelectedBus && currentSelectedBus.veic) {
        const v = currentSelectedBus.veic;
        const vLat = parseFloat(v.lat);
        const vLng = parseFloat(v.long !== undefined ? v.long : v.lng);
        const routeBearing = getRouteHeadingForBus(vLat, vLng, formattedPoints);
        const busHeading = (v.heading !== null && v.heading !== undefined) ? v.heading : null;
        if (routeBearing !== null && busHeading !== null) {
          let diff = Math.abs(busHeading - routeBearing);
          if (diff > 180) diff = 360 - diff;
          reverseFlow = diff > 90;
        }
      }

      // Busca paradas deste itinerário para exibir ao dar zoom
      let routeStops = [];
      try {
        const stopsUrl = `${SIU_BASE}/buscarParadasPorItiComCoordenadas/${codIti}/0/retornoJSONPontosItinerario`;
        const stopsData = await smartFetch(stopsUrl, true);
        routeStops = stopsData.paradas || [];
      } catch (err) {}

      activeRoutes.set(codIti, {
        codIti,
        lineCode: lineCode || "Linha",
        lineName: lineName || "",
        styleIndex,
        color: style.color,
        dash: style.dash,
        points: formattedPoints,
        stops: routeStops,
        reverseFlow,
        directionLabel
      });

      if (map) {
        map.setRoutes(activeRoutes);
        // Mantém zoom e posição do usuário intactos sem abrir zoom
      }

      fetchBusesForIti(codIti);
      mergeAndRenderVehicles();
      updateRouteStopsWithEtas();
      updateActiveRoutesTray();
      refreshAllTraceButtons(codIti, true);
      showToast(`✓ Linha ${lineCode} adicionada (${directionLabel})!`);
    } catch (e) {
      showToast("Erro ao obter traçado.");
    }
  }

  function removeRoute(codIti, preserveSelection = false) {
    codIti = parseInt(codIti, 10);
    if (!activeRoutes.has(codIti)) return;
    const r = activeRoutes.get(codIti);
    activeRoutes.delete(codIti);
    routeVehiclesMap.delete(codIti);

    if (!preserveSelection && (activeRoutes.size === 0 || (currentSelectedBus && currentSelectedBus.codIti === codIti))) {
      currentSelectedBus = null;
      if (map) {
        map.selectedBusId = null;
        map.selectedLineCode = null;
      }
      if (busDetailsContent) busDetailsContent.style.display = "none";
      if (busDetailsEmpty && activeRoutes.size === 0) busDetailsEmpty.style.display = "block";
    }

    if (map) map.setRoutes(activeRoutes);
    mergeAndRenderVehicles();
    updateRouteStopsWithEtas();
    updateActiveRoutesTray();
    refreshAllTraceButtons(codIti, false);
    if (!preserveSelection) showToast(`Linha ${r.lineCode} removida.`);
  }

  function refreshAllTraceButtons(codIti, isTracked) {
    document.querySelectorAll(`[data-trace-iti="${codIti}"]`).forEach((btn) => {
      btn.classList.toggle("active", isTracked);
      btn.textContent = isTracked
        ? btn.textContent.includes("Rota")
          ? "✕ Remover Traçado"
          : "✕ Remover"
        : btn.textContent.includes("Rota")
        ? "+ Traçar Rota Deste Ônibus"
        : "+ Traçar";
    });
    renderFavoritesTab();
  }

  if (btnClearAllRoutes) {
    btnClearAllRoutes.addEventListener("click", () => {
      activeRoutes.clear();
      routeVehiclesMap.clear();
      currentSelectedBus = null;
      if (map) {
        map.selectedBusId = null;
        map.selectedLineCode = null;
        map.setRoutes(activeRoutes);
      }
      mergeAndRenderVehicles();
      updateRouteStopsWithEtas();
      updateActiveRoutesTray();
      if (busDetailsContent) busDetailsContent.style.display = "none";
      if (busDetailsEmpty) busDetailsEmpty.style.display = "block";
      document.querySelectorAll(".btn-trace").forEach((btn) => {
        btn.classList.remove("active");
        btn.textContent = btn.textContent.includes("Rota") ? "+ Traçar Rota Deste Ônibus" : "+ Traçar";
      });
      renderFavoritesTab();
      showToast("Todos os traçados e destaques foram limpos.");
    });
  }

  function updateActiveRoutesTray() {
    if (!activeRoutesChips || !activeRoutesTray) return;
    activeRoutesChips.innerHTML = "";

    if (activeRoutes.size === 0) {
      activeRoutesTray.classList.remove("visible");
      return;
    }

    activeRoutesTray.classList.add("visible");

    activeRoutes.forEach((r) => {
      const style = ROUTE_STYLES[r.styleIndex];
      const badge = document.createElement("div");
      badge.className = "route-pill-badge";
      badge.style.backgroundColor = style.color;
      const dirText = r.directionLabel || (r.reverseFlow ? "Bairro ➔ Centro" : "Centro ➔ Bairro");
      badge.innerHTML = `
        <span class="route-pill-dir" title="Toque para alternar para o traçado do sentido oposto">⇄ ${dirText}</span>
        <span>${style.dash ? "╌" : "●"} ${r.lineCode}</span>
        <span class="route-pill-remove" title="Remover">✕</span>
      `;

      badge.querySelector(".route-pill-dir").onclick = (e) => {
        e.stopPropagation();
        window.reverseRouteFlow(r.codIti);
      };

      badge.querySelector(".route-pill-remove").onclick = (e) => {
        e.stopPropagation();
        removeRoute(r.codIti);
      };

      badge.onclick = () => {
        if (map && r.points && r.points.length > 0) {
          map.fitBounds(r.points, 35);
        }
      };

      activeRoutesChips.appendChild(badge);
    });
  }

  // --- Draggable Bottom Sheet for Mobile (Minimized 48px <-> Half-Screen 50vh Max) ---
  function setupDraggablePanel() {
    if (!panelDragHandle || !mainPanel) return;

    let startY = 0;
    let startHeight = 0;
    let isDragging = false;
    let hasDraggedPanel = false;

    panelDragHandle.addEventListener(
      "touchstart",
      (e) => {
        if (window.innerWidth >= 768) return;
        isDragging = true;
        hasDraggedPanel = false;
        startY = e.touches[0].clientY;
        startHeight = mainPanel.offsetHeight;
        mainPanel.classList.add("dragging");
      },
      { passive: true }
    );

    window.addEventListener(
      "touchmove",
      (e) => {
        if (!isDragging || window.innerWidth >= 768) return;
        const deltaY = e.touches[0].clientY - startY;
        if (Math.abs(deltaY) > 5) hasDraggedPanel = true;

        const maxHeight = Math.round(window.innerHeight * 0.50); // Máximo metade da tela
        const minHeight = 48; // Minimizável a 48px
        let newHeight = startHeight - deltaY;

        if (newHeight < minHeight) newHeight = minHeight;
        if (newHeight > maxHeight) newHeight = maxHeight;

        mainPanel.style.height = `${newHeight}px`;
      },
      { passive: true }
    );

    window.addEventListener("touchend", () => {
      if (!isDragging || window.innerWidth >= 768) return;
      isDragging = false;
      mainPanel.classList.remove("dragging");

      if (hasDraggedPanel) {
        const currentHeight = mainPanel.offsetHeight;
        const snapMin = 48;
        const snapHalf = Math.round(window.innerHeight * 0.50);

        if (currentHeight < (snapMin + snapHalf) / 2) {
          collapsePanel();
        } else {
          expandPanel();
        }
      }
    });

    panelDragHandle.addEventListener("click", (e) => {
      if (hasDraggedPanel) {
        hasDraggedPanel = false;
        return;
      }
      togglePanel();
    });

    const tabsBar = document.querySelector(".tabs");
    if (tabsBar) {
      tabsBar.addEventListener("click", () => {
        if (mainPanel.offsetHeight <= 70) {
          expandPanel();
        }
      });
    }

    const rowOrigin = document.getElementById("row-origin");
    if (rowOrigin) {
      rowOrigin.addEventListener("click", (e) => {
        if (e.target.id !== "btn-edit-origin") expandPanel();
      });
    }

    const rowDest = document.getElementById("row-dest");
    if (rowDest) {
      rowDest.addEventListener("click", (e) => {
        if (e.target.id !== "btn-edit-dest") expandPanel();
      });
    }
  }

  // --- TRENSURB RAILWAY TRACKING & PREDICTIONS (Linha 1: POA ⇄ Canoas ⇄ NH) ---
  const TRENSURB_STATIONS = [
    { id: 1, name: "Mercado", short: "MERC", city: "Porto Alegre", lat: -30.0278, lng: -51.2289, vip: true },
    { id: 2, name: "Rodoviária", short: "RODO", city: "Porto Alegre", lat: -30.0242, lng: -51.2186, vip: false },
    { id: 3, name: "São Pedro", short: "SPED", city: "Porto Alegre", lat: -30.0075, lng: -51.2092, vip: false },
    { id: 4, name: "Farrapos", short: "FARR", city: "Porto Alegre", lat: -29.9961, lng: -51.1978, vip: false },
    { id: 5, name: "Aeroporto", short: "AERO", city: "Porto Alegre", lat: -29.9886, lng: -51.1897, vip: false },
    { id: 6, name: "Anchieta", short: "ANCH", city: "Porto Alegre", lat: -29.9744, lng: -51.1844, vip: false },
    { id: 7, name: "Niterói", short: "NITE", city: "Canoas", lat: -29.9536, lng: -51.1836, vip: false },
    { id: 8, name: "Fátima", short: "FATI", city: "Canoas", lat: -29.9392, lng: -51.1814, vip: false },
    { id: 9, name: "Canoas", short: "CANO", city: "Canoas", lat: -29.9197, lng: -51.1803, vip: true },
    { id: 10, name: "Mathias Velho", short: "MVEL", city: "Canoas", lat: -29.9042, lng: -51.1800, vip: true },
    { id: 11, name: "São Luís", short: "SLUI", city: "Canoas", lat: -29.8911, lng: -51.1806, vip: true },
    { id: 12, name: "Petrobras", short: "PETR", city: "Canoas/Esteio", lat: -29.8731, lng: -51.1814, vip: false },
    { id: 13, name: "Esteio", short: "ESTE", city: "Esteio", lat: -29.8542, lng: -51.1822, vip: false },
    { id: 14, name: "Luiz Pasteur", short: "LPAZ", city: "Sapucaia", lat: -29.8394, lng: -51.1683, vip: false },
    { id: 15, name: "Sapucaia", short: "SAPU", city: "Sapucaia", lat: -29.8272, lng: -51.1506, vip: false },
    { id: 16, name: "Unisinos", short: "UNIS", city: "São Leopoldo", lat: -29.7958, lng: -51.1500, vip: false },
    { id: 17, name: "São Leopoldo", short: "SLEO", city: "São Leopoldo", lat: -29.7667, lng: -51.1461, vip: false },
    { id: 18, name: "Rio dos Sinos", short: "RSIN", city: "São Leopoldo", lat: -29.7508, lng: -51.1394, vip: false },
    { id: 19, name: "Santo Afonso", short: "SAFO", city: "Novo Hamburgo", lat: -29.7289, lng: -51.1331, vip: false },
    { id: 20, name: "Fenac", short: "FENC", city: "Novo Hamburgo", lat: -29.7042, lng: -51.1344, vip: false },
    { id: 21, name: "Novo Hamburgo", short: "NHAM", city: "Novo Hamburgo", lat: -29.6869, lng: -51.1319, vip: false }
  ];

  let trensurbDistances = [0];
  for (let i = 0; i < TRENSURB_STATIONS.length - 1; i++) {
    const d = calcDistanceMeters(
      TRENSURB_STATIONS[i].lat,
      TRENSURB_STATIONS[i].lng,
      TRENSURB_STATIONS[i + 1].lat,
      TRENSURB_STATIONS[i + 1].lng
    );
    trensurbDistances.push(trensurbDistances[i] + d);
  }
  const trensurbTotalMeters = trensurbDistances[trensurbDistances.length - 1];

  function getTrensurbCoordAtFraction(frac) {
    frac = Math.max(0, Math.min(1, frac));
    const targetMeters = frac * trensurbTotalMeters;
    for (let i = 0; i < TRENSURB_STATIONS.length - 1; i++) {
      if (targetMeters >= trensurbDistances[i] && targetMeters <= trensurbDistances[i + 1]) {
        const segSpan = trensurbDistances[i + 1] - trensurbDistances[i];
        const segFrac = segSpan > 0 ? (targetMeters - trensurbDistances[i]) / segSpan : 0;
        const lat = TRENSURB_STATIONS[i].lat + (TRENSURB_STATIONS[i + 1].lat - TRENSURB_STATIONS[i].lat) * segFrac;
        const lng = TRENSURB_STATIONS[i].lng + (TRENSURB_STATIONS[i + 1].lng - TRENSURB_STATIONS[i].lng) * segFrac;
        return { lat, lng, segIndex: i };
      }
    }
    return {
      lat: TRENSURB_STATIONS[TRENSURB_STATIONS.length - 1].lat,
      lng: TRENSURB_STATIONS[TRENSURB_STATIONS.length - 1].lng,
      segIndex: TRENSURB_STATIONS.length - 2
    };
  }

  const TRENSURB_FLEET_DEFS = [
    { id: "102", offsetMinutes: 0, isNewModel: false, modelLabel: "Série 100 (Clássico)" },
    { id: "204", offsetMinutes: 18, isNewModel: true, modelLabel: "Série 200 (Novo Aerodinâmico)" },
    { id: "108", offsetMinutes: 36, isNewModel: false, modelLabel: "Série 100 (Clássico)" },
    { id: "210", offsetMinutes: 54, isNewModel: true, modelLabel: "Série 200 (Novo Aerodinâmico)" },
    { id: "114", offsetMinutes: 72, isNewModel: false, modelLabel: "Série 100 (Clássico)" },
    { id: "212", offsetMinutes: 90, isNewModel: true, modelLabel: "Série 200 (Novo Aerodinâmico)" }
  ];

  function calculateTrensurbTrains() {
    const roundTripSec = 108 * 60;
    const oneWaySec = 54 * 60;
    const nowSec = Date.now() / 1000;

    return TRENSURB_FLEET_DEFS.map((tDef) => {
      const elapsed = (nowSec + tDef.offsetMinutes * 60) % roundTripSec;
      const isNorth = elapsed < oneWaySec;
      const frac = isNorth ? elapsed / oneWaySec : 1 - (elapsed - oneWaySec) / oneWaySec;
      const direction = isNorth ? "Novo Hamburgo (Norte)" : "Mercado (Sul)";

      const pos = getTrensurbCoordAtFraction(frac);
      const speed = Math.round(48 + 14 * Math.sin(frac * Math.PI * 4));

      const nextStIndex = isNorth
        ? Math.min(pos.segIndex + 1, TRENSURB_STATIONS.length - 1)
        : Math.max(pos.segIndex, 0);
      const nextSt = TRENSURB_STATIONS[nextStIndex];

      const distToNext = calcDistanceMeters(pos.lat, pos.lng, nextSt.lat, nextSt.lng);
      const etaSec = Math.max(30, Math.round(distToNext / ((speed * 1000) / 3600)));
      const etaMin = Math.ceil(etaSec / 60);

      return {
        trainId: tDef.id,
        shortName: tDef.isNewModel ? `S200-${tDef.id}` : `S100-${tDef.id}`,
        direction,
        isNorth,
        isNewModel: tDef.isNewModel,
        modelLabel: tDef.modelLabel,
        frac,
        lat: pos.lat,
        lng: pos.lng,
        speed,
        nextStation: nextSt.name,
        nextStationId: nextSt.id,
        etaMin
      };
    });
  }

  function selectTrensurbStation(st) {
    switchTab("tab-stop", false);
    updateMinimizedPill(`🚈 Estação ${st.name} • toque para horários`);

    if (stopDetailsEmpty) stopDetailsEmpty.style.display = "none";
    if (stopDetailsContent) stopDetailsContent.style.display = "block";

    if (stopTitle) stopTitle.innerHTML = `Estação ${st.name} <span style="font-size:0.85rem;color:#38bdf8;">🚈 Trensurb</span>`;
    if (stopCode) {
      stopCode.innerHTML = `
        <span style="color:#38bdf8;font-weight:700;">Linha 1 Metrô Trensurb</span> • ${st.city} ${st.vip ? "• ⭐ Estação Principal" : ""}
      `;
    }

    const trains = calculateTrensurbTrains();
    const arrivalsMercado = [];
    const arrivalsNH = [];

    trains.forEach((tr) => {
      if (tr.isNorth && st.id >= tr.nextStationId) {
        const distM = trensurbDistances[st.id - 1] - tr.frac * trensurbTotalMeters;
        const mins = Math.max(1, Math.round(distM / ((tr.speed * 1000) / 3600) / 60));
        arrivalsNH.push({ train: tr, mins, distKm: (distM / 1000).toFixed(1) });
      } else if (!tr.isNorth && st.id <= tr.nextStationId) {
        const distM = tr.frac * trensurbTotalMeters - trensurbDistances[st.id - 1];
        const mins = Math.max(1, Math.round(distM / ((tr.speed * 1000) / 3600) / 60));
        arrivalsMercado.push({ train: tr, mins, distKm: (distM / 1000).toFixed(1) });
      }
    });

    arrivalsMercado.sort((a, b) => a.mins - b.mins);
    arrivalsNH.sort((a, b) => a.mins - b.mins);

    if (stopForecastsList) {
      let html = `<div style="font-weight:700;font-size:0.85rem;color:#38bdf8;margin-bottom:8px;">🚆 Previsões de Chegada em Tempo Real</div>`;

      // Sentido Mercado (POA - Sul) - AZUL
      html += `<div style="font-weight:700;font-size:0.78rem;color:#38bdf8;margin:6px 0;">↓ Sentido Mercado (Sul / Porto Alegre) — AZUL:</div>`;
      if (arrivalsMercado.length > 0) {
        arrivalsMercado.slice(0, 2).forEach((arr) => {
          const etaDate = new Date(Date.now() + arr.mins * 60000);
          const clock = etaDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          const iconEmoji = arr.train.isNewModel ? "🚆" : "🚈";
          const glassBadge = arr.train.isNewModel
            ? `<span class="train-glass-tag glass-yellow" style="position:static;display:inline-block;padding:1px 6px;margin-left:4px;">❄️ AR NOVO</span>`
            : `<span class="train-glass-tag glass-white" style="position:static;display:inline-block;padding:1px 6px;margin-left:4px;">💨 S100</span>`;
          html += `
            <div class="eta-card-live" style="border-left: 4px solid #0284c7;background:rgba(2,132,199,0.12);margin-bottom:6px;">
              <div class="eta-header-row">
                <span class="eta-badge-live" style="background:#0284c7;">⏱️ Em ${arr.mins} min (${clock})</span>
                <span style="font-size:0.7rem;color:#94a3b8;">${arr.distKm} km • ${arr.train.speed} km/h</span>
              </div>
              <div style="font-weight:800;color:#fff;margin-top:3px;display:flex;align-items:center;gap:4px;">
                ${iconEmoji} Trem ${arr.train.trainId} — <span style="color:#38bdf8;">${arr.train.modelLabel}</span> ${glassBadge}
              </div>
            </div>
          `;
        });
      } else {
        html += `<div style="font-size:0.72rem;color:var(--text-muted);margin-bottom:6px;">Nenhum trem nesta direção nos próximos minutos.</div>`;
      }

      // Sentido Novo Hamburgo (Norte) - VERMELHO
      html += `<div style="font-weight:700;font-size:0.78rem;color:#ef4444;margin:10px 0 6px 0;">↑ Sentido Novo Hamburgo (Norte) — VERMELHO:</div>`;
      if (arrivalsNH.length > 0) {
        arrivalsNH.slice(0, 2).forEach((arr) => {
          const etaDate = new Date(Date.now() + arr.mins * 60000);
          const clock = etaDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          const iconEmoji = arr.train.isNewModel ? "🚆" : "🚈";
          const glassBadge = arr.train.isNewModel
            ? `<span class="train-glass-tag glass-yellow" style="position:static;display:inline-block;padding:1px 6px;margin-left:4px;">❄️ AR NOVO</span>`
            : `<span class="train-glass-tag glass-white" style="position:static;display:inline-block;padding:1px 6px;margin-left:4px;">💨 S100</span>`;
          html += `
            <div class="eta-card-live" style="border-left: 4px solid #dc2626;background:rgba(220,38,38,0.12);margin-bottom:6px;">
              <div class="eta-header-row">
                <span class="eta-badge-live" style="background:#dc2626;">⏱️ Em ${arr.mins} min (${clock})</span>
                <span style="font-size:0.7rem;color:#94a3b8;">${arr.distKm} km • ${arr.train.speed} km/h</span>
              </div>
              <div style="font-weight:800;color:#fff;margin-top:3px;display:flex;align-items:center;gap:4px;">
                ${iconEmoji} Trem ${arr.train.trainId} — <span style="color:#f87171;">${arr.train.modelLabel}</span> ${glassBadge}
              </div>
            </div>
          `;
        });
      } else {
        html += `<div style="font-size:0.72rem;color:var(--text-muted);margin-bottom:6px;">Nenhum trem nesta direção nos próximos minutos.</div>`;
      }

      stopForecastsList.innerHTML = html;
    }

    if (stopLinesWrap) {
      stopLinesWrap.innerHTML = `
        <div style="font-size:0.75rem;color:#cbd5e1;line-height:1.4;">
          <b>Linha 1 Trensurb:</b> 22 Estações operando diariamente das 05h às 23h20.<br>
          Intervalo médio de 10 a 12 minutos nos horários de pico.
        </div>
      `;
    }
  }

  function selectTrain(tr) {
    switchTab("tab-bus", false);
    updateMinimizedPill(`🚆 Trem ${tr.trainId} (${tr.direction}) • toque p/ detalhes`);

    if (busDetailsEmpty) busDetailsEmpty.style.display = "none";
    if (busDetailsContent) busDetailsContent.style.display = "block";

    const dirColor = tr.isNorth ? "#ef4444" : "#38bdf8";
    const dirBg = tr.isNorth ? "#dc2626" : "#0284c7";
    const dirArrow = tr.isNorth ? "↑" : "↓";
    const iconEmoji = tr.isNewModel ? "🚆" : "🚈";

    if (busCardTitle) {
      const glassBadge = tr.isNewModel
        ? `<span class="train-glass-tag glass-yellow" style="position:static;display:inline-block;padding:2px 7px;font-size:0.75rem;font-weight:700;">❄️ AR NOVO</span>`
        : `<span class="train-glass-tag glass-white" style="position:static;display:inline-block;padding:2px 7px;font-size:0.75rem;font-weight:700;">💨 S100</span>`;
      busCardTitle.innerHTML = `${iconEmoji} Trem ${tr.trainId} ${glassBadge} <span style="font-size:0.75rem;background:${dirBg};color:#fff;padding:2px 8px;border-radius:10px;font-weight:700;">${tr.modelLabel}</span>`;
    }
    if (busCardDesc) {
      const windowType = tr.isNewModel
        ? `<b style="color:#f59e0b;">Vidros Amarelos Térmicos (Ar Condicionado)</b>`
        : `<b style="color:#cbd5e1;">Vidros Brancos Tradicionais (Ventilação)</b>`;
      busCardDesc.innerHTML = `Sentido <b style="color:${dirColor};">${dirArrow} ${tr.direction}</b> • Velocidade: <span style="color:#10b981;font-weight:700;">${tr.speed} km/h</span><br><span style="font-size:0.72rem;">${windowType}</span>`;
    }

    if (busTraceBtnSlot) {
      busTraceBtnSlot.innerHTML = `
        <button class="btn-primary" style="background:${dirBg};width:100%;padding:8px;font-size:0.8rem;border-radius:8px;" onclick="window.focusTrensurbTrack()">
          ${iconEmoji} Acompanhar Linha no Mapa
        </button>
      `;
    }

    if (busStopsTimeline) {
      let html = `<div style="font-weight:700;font-size:0.82rem;color:#38bdf8;margin-bottom:8px;">Próximas Estações deste Trem:</div>`;

      const upcomingStations = [];
      if (tr.isNorth) {
        for (let i = tr.nextStationId - 1; i < TRENSURB_STATIONS.length; i++) {
          const st = TRENSURB_STATIONS[i];
          const distM = trensurbDistances[st.id - 1] - tr.frac * trensurbTotalMeters;
          const mins = Math.max(1, Math.round(distM / ((tr.speed * 1000) / 3600) / 60));
          upcomingStations.push({ st, mins });
        }
      } else {
        for (let i = tr.nextStationId - 1; i >= 0; i--) {
          const st = TRENSURB_STATIONS[i];
          const distM = tr.frac * trensurbTotalMeters - trensurbDistances[st.id - 1];
          const mins = Math.max(1, Math.round(distM / ((tr.speed * 1000) / 3600) / 60));
          upcomingStations.push({ st, mins });
        }
      }

      if (upcomingStations.length === 0) {
        html += `<div style="font-size:0.75rem;color:var(--text-muted)">Trem próximo ao terminal de linha.</div>`;
      } else {
        upcomingStations.slice(0, 8).forEach((item, idx) => {
          const etaDate = new Date(Date.now() + item.mins * 60000);
          const clock = etaDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          const isNext = idx === 0;
          html += `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:7px 10px;background:${isNext ? "rgba(2,132,199,0.18)" : "rgba(30,41,59,0.6)"};border:1px solid ${isNext ? "#0284c7" : "#334155"};border-radius:8px;margin-bottom:5px;">
              <div>
                <span style="font-weight:700;font-size:0.82rem;color:#fff;">${item.st.vip ? "⭐" : "🚈"} Estação ${item.st.name}</span>
                <div style="font-size:0.68rem;color:#94a3b8;">${item.st.city}</div>
              </div>
              <div style="text-align:right;">
                <span style="font-weight:800;font-size:0.82rem;color:${isNext ? "#38bdf8" : "#e2e8f0"};">${item.mins} min</span>
                <div style="font-size:0.68rem;color:#94a3b8;">${clock}</div>
              </div>
            </div>
          `;
        });
      }

      busStopsTimeline.innerHTML = html;
    }
  }

  let showTrensurb = localStorage.getItem("busradar_show_trensurb") === "true";
  let trensurbInterval = null;

  window.isTrensurbEnabled = function () {
    return showTrensurb;
  };

  window.setTrensurbEnabled = function (enabled) {
    showTrensurb = Boolean(enabled);
    localStorage.setItem("busradar_show_trensurb", showTrensurb ? "true" : "false");
    initTrensurb();
    renderTripMatchesList();
    if (map) {
      if (!showTrensurb) {
        map.setTrainTrack([]);
        map.setTrainStations([]);
        map.setTrains([]);
      }
    }
  };

  function initTrensurb() {
    if (!map) return;
    if (!showTrensurb) {
      if (trensurbInterval) {
        clearInterval(trensurbInterval);
        trensurbInterval = null;
      }
      if (typeof map.setTrainTrack === "function") map.setTrainTrack([]);
      if (typeof map.setTrainStations === "function") map.setTrainStations([]);
      if (typeof map.setTrains === "function") map.setTrains([]);
      return;
    }

    // 1. Plot railway track
    const trackCoords = TRENSURB_STATIONS.map((s) => ({ lat: s.lat, lng: s.lng }));
    if (typeof map.setTrainTrack === "function") {
      map.setTrainTrack(trackCoords);
    }

    // 2. Set stations
    map.setTrainStations(TRENSURB_STATIONS, (st) => selectTrensurbStation(st));

    // 3. Update train positions continuously
    function updateTrains() {
      if (!showTrensurb) return;
      const activeTrains = calculateTrensurbTrains();
      map.setTrains(activeTrains, (tr) => selectTrain(tr));
    }

    updateTrains();
    if (trensurbInterval) clearInterval(trensurbInterval);
    trensurbInterval = setInterval(updateTrains, 3000);
    logMsg("Trensurb: Linha 1 e trens em circulação inicializados com sucesso.");
  }

  window.focusTrensurbTrack = function () {
    if (map) {
      map.setView(-29.9197, -51.1803, 13);
      showToast("🚈 Linha 1 Trensurb (Mercado ⇄ Canoas ⇄ NH)");
    }
  };

  // --- DEVELOPER MODE & LOGS (5 Toques no Logo) ---
  const appLogoArea = document.getElementById("app-logo-area");
  const devTelemetryBar = document.getElementById("dev-telemetry-bar");
  const devGpsInfo = document.getElementById("dev-gps-info");
  const devTilesInfo = document.getElementById("dev-tiles-info");
  const devBtnOpenLog = document.getElementById("dev-btn-open-log");
  const devBtnSaveLog = document.getElementById("dev-btn-save-log");
  const devBtnShareLog = document.getElementById("dev-btn-share-log");
  const devBtnCloseDev = document.getElementById("dev-btn-close-dev");

  let appLogoTapCount = 0;
  let appLogoTapTimer = null;
  let appLogoSingleTapTimer = null;
  let isDevModeActive = localStorage.getItem("busradar_dev_mode") === "1";

  if (isDevModeActive && devTelemetryBar) {
    devTelemetryBar.style.display = "flex";
  }

  function updateDevTelemetryDisplay() {
    if (!isDevModeActive || !devTelemetryBar) return;
    if (devGpsInfo) {
      devGpsInfo.textContent = userCoords
        ? `GPS: ${userCoords.lat.toFixed(4)}, ${userCoords.lng.toFixed(4)}`
        : "GPS: Aguardando...";
    }
    if (devTilesInfo && map) {
      devTilesInfo.textContent = `🔍 Zoom: ${map.getZoom().toFixed(1)} (OpenStreetMap)`;
    }
  }

  function setDevMode(active) {
    isDevModeActive = active;
    try {
      localStorage.setItem("busradar_dev_mode", active ? "1" : "0");
    } catch (e) {}
    if (devTelemetryBar) {
      devTelemetryBar.style.display = active ? "flex" : "none";
    }
    if (active) updateDevTelemetryDisplay();
    showToast(active ? "🚀 Modo Desenvolvedor ATIVADO!" : "Modo Desenvolvedor desativado.");
    logMsg("Modo Desenvolvedor " + (active ? "Ativado" : "Desativado"));
  }

  if (appLogoArea) {
    appLogoArea.addEventListener("click", () => {
      appLogoTapCount++;
      clearTimeout(appLogoTapTimer);
      clearTimeout(appLogoSingleTapTimer);

      appLogoTapTimer = setTimeout(() => {
        appLogoTapCount = 0;
      }, 1600);

      if (appLogoTapCount >= 5) {
        appLogoTapCount = 0;
        clearTimeout(appLogoSingleTapTimer);
        setDevMode(!isDevModeActive);
      } else if (appLogoTapCount === 1) {
        appLogoSingleTapTimer = setTimeout(() => {
          if (appLogoTapCount === 1) {
            appLogoTapCount = 0;
            if (typeof openAboutModal === "function") openAboutModal();
          }
        }, 320);
      } else if (appLogoTapCount === 3 || appLogoTapCount === 4) {
        showToast(`Faltam ${5 - appLogoTapCount} toques para o Modo Desenvolvedor...`);
      }
    });
  }

  if (devBtnCloseDev) {
    devBtnCloseDev.addEventListener("click", () => {
      setDevMode(false);
    });
  }

  // Atualiza telemetria (GPS + Zoom) no Modo Desenvolvedor
  setInterval(updateDevTelemetryDisplay, 900);

  // Abrir Logs apenas pelo Modo Desenvolvedor
  if (devBtnOpenLog) {
    devBtnOpenLog.addEventListener("click", () => {
      if (debugLogDrawer) {
        debugLogDrawer.classList.toggle("open");
        if (debugLogDrawer.classList.contains("open") && window.AndroidBridge && window.AndroidBridge.getLogFilePath) {
          try {
            const p = window.AndroidBridge.getLogFilePath();
            logMsg("Arquivo local de log: " + p);
          } catch (e) {}
        }
      }
    });
  }

  // Salvar .log escolhendo o local (SAF no Android / File System Access API ou download na Web)
  window.onNativeLogSaved = function (ok) {
    showToast(ok ? "💾 Arquivo .log salvo com sucesso!" : "⚠️ Não foi possível salvar o .log.");
  };

  function buildUnifiedLogText() {
    const jsPart = (window.appLogs || []).join("\n");
    if (window.AndroidBridge && typeof window.AndroidBridge.readNativeLog === "function") {
      let nativePart = "";
      try {
        nativePart = window.AndroidBridge.readNativeLog() || "";
      } catch (e) {}
      return "=== LOG NATIVO (Android) ===\n" + nativePart + "\n\n=== LOG DO APP ===\n" + jsPart;
    }
    return jsPart;
  }

  async function saveLogText(allText) {
    if (!allText || !allText.trim()) {
      showToast("Ainda não há linhas de log registradas.");
      return;
    }

    if (window.AndroidBridge && typeof window.AndroidBridge.saveLogWithPicker === "function") {
      window.AndroidBridge.saveLogWithPicker(allText);
      return;
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const fileName = `BusRadar_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}.log`;

    if (typeof window.showSaveFilePicker === "function") {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: "Log do BusRadar", accept: { "text/plain": [".log", ".txt"] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(allText);
        await writable.close();
        showToast("💾 Arquivo .log salvo no local escolhido!");
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }

    const blob = new Blob([allText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("💾 Download do arquivo .log iniciado!");
  }

  if (devBtnSaveLog) {
    devBtnSaveLog.addEventListener("click", () => {
      saveLogText(buildUnifiedLogText());
    });
  }

  if (devBtnShareLog) {
    devBtnShareLog.addEventListener("click", async () => {
      const texto = buildUnifiedLogText();
      if (!texto || !texto.trim()) {
        showToast("Ainda não há linhas de log registradas.");
        return;
      }
      if (window.AndroidBridge && typeof window.AndroidBridge.shareLog === "function") {
        window.AndroidBridge.shareLog(texto);
        return;
      }
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ title: "BusRadar log", text: texto });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
      }
      saveLogText(texto);
    });
  }

  // --- PREFERÊNCIAS DIRETAS NO SOBRE (Trensurb & Auto-Update) ---
  const chkShowTrensurbAbout = document.getElementById("chk-show-trensurb");
  if (chkShowTrensurbAbout) {
    chkShowTrensurbAbout.checked = showTrensurb;
    chkShowTrensurbAbout.addEventListener("change", () => {
      setTrensurbEnabled(chkShowTrensurbAbout.checked);
      showToast(`🚆 Trensurb ${chkShowTrensurbAbout.checked ? "ativado" : "ocultado"} no mapa.`);
    });
  }

  // --- NOVIDADES & HISTÓRICO DE VERSÕES ---
  const VERSION_HISTORY = window.BUSRADAR_CHANGELOG || [];

  function renderChangelogHistory() {
    const el = document.getElementById("about-changelog-list");
    if (!el) return;
    el.innerHTML = VERSION_HISTORY.map((item, idx) => `
      <div style="background:rgba(255,255,255,0.04);border:1px solid ${idx === 0 ? "rgba(59,130,246,0.4)" : "rgba(255,255,255,0.08)"};border-radius:10px;padding:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:5px;">
          <span style="font-size:0.8rem;font-weight:800;color:${idx === 0 ? "#60a5fa" : "#e2e8f0"};">v${item.version} ${idx === 0 ? "• Atual" : ""}</span>
          <span style="font-size:0.68rem;color:var(--text-muted);">${item.date || ""}</span>
        </div>
        <ul style="margin:0;padding-left:16px;display:flex;flex-direction:column;gap:4px;font-size:0.72rem;color:#cbd5e1;line-height:1.35;">
          ${(item.notes || item.highlights || []).map((h) => `<li>${h}</li>`).join("")}
        </ul>
      </div>
    `).join("");
  }
  renderChangelogHistory();

  // --- PROXIMITY ALARM & AUDIO CHIME (Avisa quando o ônibus estiver chegando até você/parada) ---
  const ALARM_THRESHOLDS = [1, 2, 3, 5];

  function getAlarmThresholdMins() {
    try {
      const saved = parseInt(localStorage.getItem("busradar_alarm_mins") || "2", 10);
      return ALARM_THRESHOLDS.includes(saved) ? saved : 2;
    } catch (e) {
      return 2;
    }
  }

  function setAlarmThresholdMins(mins) {
    const val = ALARM_THRESHOLDS.includes(mins) ? mins : 2;
    try { localStorage.setItem("busradar_alarm_mins", String(val)); } catch (e) {}
    if (activeTripAlarm && (activeTripAlarm.type === "boarding" || activeTripAlarm.type === "bus")) {
      activeTripAlarm.thresholdMins = val;
      activeTripAlarm.triggered = false;
      renderActiveAlarmBanner();
      checkActiveTripAlarm();
    }
    return val;
  }

  function cycleAlarmThresholdMins() {
    const cur = getAlarmThresholdMins();
    const idx = ALARM_THRESHOLDS.indexOf(cur);
    const next = ALARM_THRESHOLDS[(idx + 1) % ALARM_THRESHOLDS.length];
    return setAlarmThresholdMins(next);
  }

  function playProximityChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = "sine";
        osc.frequency.setValueAtTime(587.33, ctx.currentTime);
        osc.frequency.setValueAtTime(880.00, ctx.currentTime + 0.12);
        gain.gain.setValueAtTime(0.3, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
        osc.start();
        osc.stop(ctx.currentTime + 0.5);
      }
    } catch (e) {}

    if (navigator.vibrate) {
      try {
        navigator.vibrate([200, 100, 200, 100, 350]);
      } catch (e) {}
    }
  }

  const btnAlarmBus = document.getElementById("btn-alarm-bus");
  if (btnAlarmBus) {
    btnAlarmBus.addEventListener("click", () => {
      if (!currentSelectedBus || !currentSelectedBus.veic) {
        showToast("Selecione um ônibus primeiro.");
        return;
      }
      const veic = currentSelectedBus.veic;
      const busId = String(veic.numVeicGestor || veic.veic || "selecionado");
      if (activeTripAlarm && activeTripAlarm.type === "bus" && String(activeTripAlarm.busId) === busId) {
        activeTripAlarm = null;
        btnAlarmBus.classList.remove("active");
        btnAlarmBus.textContent = "🔔 Avisar";
        renderActiveAlarmBanner();
        showToast("Alarme de proximidade desativado.");
        return;
      }

      const stopTarget = currentSelectedStop && (currentSelectedStop.y || currentSelectedStop.lat) ? currentSelectedStop : null;
      const targetLat = stopTarget ? parseFloat(stopTarget.y !== undefined ? stopTarget.y : stopTarget.lat) : (userCoords ? userCoords.lat : CANOAS_CENTRO.lat);
      const targetLng = stopTarget ? parseFloat(stopTarget.x !== undefined ? stopTarget.x : stopTarget.lng) : (userCoords ? userCoords.lng : CANOAS_CENTRO.lng);
      const targetLabel = stopTarget
        ? (stopTarget.desc || `Parada ${stopTarget.cod}`).split("-")[0].trim()
        : "sua posição GPS";

      const thresholdMins = getAlarmThresholdMins();
      ensureNativeNotifPerm();
      activeTripAlarm = {
        type: "bus",
        busId,
        codIti: currentSelectedBus.codIti,
        lineCode: currentSelectedBus.lineCode || normLineCode(veic.descricao || veic.sgLin || ""),
        targetLat,
        targetLng,
        targetLabel,
        label: `Ônibus ${busId} ➔ ${targetLabel}`,
        thresholdMins,
        statusText: "calculando distância...",
        triggered: false
      };
      btnAlarmBus.classList.add("active");
      btnAlarmBus.textContent = "🔕 Alarme Ligado";
      renderActiveAlarmBanner();
      playProximityChime();
      showToast(`🔔 Alarme ativado! Aviso quando faltar ≤${thresholdMins} min até ${targetLabel}.`);
      checkActiveTripAlarm();
    });
  }

  // --- ABOUT MODAL (Sobre o App) ---
  const btnAbout = document.getElementById("btn-about");
  const aboutModal = document.getElementById("about-modal");
  const btnCloseAbout = document.getElementById("btn-close-about");
  const btnModalOk = document.getElementById("btn-modal-ok");
  const btnHeaderDownload = document.getElementById("btn-header-download");

  if (btnHeaderDownload && !window.AndroidBridge) {
    btnHeaderDownload.style.display = "flex";
  }

  // Deploy silencioso via ADB (disponível apenas no PC em localhost)
  const adbPushCard = document.getElementById("adb-push-card");
  const btnAdbInstall = document.getElementById("btn-adb-install");
  const btnAdbConnect = document.getElementById("btn-adb-connect");
  const adbWifiHost = document.getElementById("adb-wifi-host");
  const adbStatusText = document.getElementById("adb-status-text");
  const isLocalPc = !window.AndroidBridge && (location.hostname === "localhost" || location.hostname === "127.0.0.1");

  async function refreshAdbStatus() {
    if (!isLocalPc || !adbPushCard) return;
    adbPushCard.style.display = "block";
    try {
      const res = await fetch("/api/adb/status");
      const data = await res.json();
      if (adbStatusText) {
        if (data.devices && data.devices.length > 0) {
          adbStatusText.innerHTML = `<span style="color:#34d399;font-weight:700;">✓ Dispositivo conectado:</span> ${data.devices.join(", ")}`;
        } else {
          adbStatusText.textContent = "Nenhum celular ADB conectado. Conecte via USB ou informe IP:Porta Wi-Fi.";
        }
      }
    } catch (e) {}
  }

  if (isLocalPc && adbPushCard) {
    adbPushCard.style.display = "block";
    if (btnAdbConnect && adbWifiHost) {
      btnAdbConnect.addEventListener("click", async () => {
        const host = adbWifiHost.value.trim();
        if (!host) return showToast("Informe IP:Porta da Depuração Sem Fio");
        btnAdbConnect.disabled = true;
        try {
          const res = await fetch("/api/adb/connect", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ host })
          });
          const data = await res.json();
          showToast(data.ok ? "✓ ADB Wi-Fi conectado!" : `⚠️ ${data.output || data.erro || "Falha ao conectar"}`);
          refreshAdbStatus();
        } catch (e) {
          showToast("Erro ao conectar ADB");
        } finally {
          btnAdbConnect.disabled = false;
        }
      });
    }
    if (btnAdbInstall) {
      btnAdbInstall.addEventListener("click", async () => {
        btnAdbInstall.disabled = true;
        btnAdbInstall.textContent = "⏳ Enviando...";
        try {
          const res = await fetch("/api/adb/install", { method: "POST" });
          const data = await res.json();
          if (data.ok) {
            showToast("✅ APK instalado silenciosamente no celular!");
            if (adbStatusText) adbStatusText.innerHTML = `<span style="color:#34d399;font-weight:700;">✅ Instalado sem prompts!</span>`;
          } else {
            showToast(`⚠️ ${data.erro || data.output || "Falha no deploy ADB"}`);
          }
        } catch (e) {
          showToast("Erro na instalação via ADB");
        } finally {
          btnAdbInstall.disabled = false;
          btnAdbInstall.textContent = "⚡ Enviar Agora";
        }
      });
    }
  }

  // --- AUTO-UPDATER INSTANTÂNEO OTA (Web-Bundle via GitHub Releases, sem reinstalar APK) ---
  const apkUpdaterCard = document.getElementById("apk-updater-card");
  const apkCurrentVerEl = document.getElementById("apk-current-version");
  const apkUpdateStatusEl = document.getElementById("apk-update-status");
  const apkUpdateNotesEl = document.getElementById("apk-update-notes");
  const apkProgressWrap = document.getElementById("apk-update-progress-wrap");
  const apkProgressBar = document.getElementById("apk-update-progress-bar");
  const updaterGhInput = document.getElementById("updater-gh-repo");
  const btnCheckApkUpdate = document.getElementById("btn-check-apk-update");
  const btnInstallApkUpdate = document.getElementById("btn-install-apk-update");
  const autoUpdateRow = document.getElementById("auto-update-setting-row");
  const chkAutoUpdate = document.getElementById("chk-auto-update");

  let pendingOtaUpdate = null;
  let otaReadyVersion = null;
  let lastUpdateCheckAt = 0;

  const hasNativeUpdater = !!(window.AndroidBridge && typeof window.AndroidBridge.checkForUpdates === "function");

  function readUpdatePrefs() {
    if (!window.AndroidBridge || typeof window.AndroidBridge.getUpdatePrefs !== "function") {
      return {};
    }
    try {
      return JSON.parse(window.AndroidBridge.getUpdatePrefs() || "{}");
    } catch (e) {
      return {};
    }
  }

  function renderUpdaterState() {
    if (!hasNativeUpdater) return;
    const prefs = readUpdatePrefs();
    if (chkAutoUpdate) {
      chkAutoUpdate.checked = (prefs.autoUpdate !== false);
    }
    if (updaterGhInput && !updaterGhInput.value) {
      updaterGhInput.value = prefs.ghRepo || "jhona1234-del/busradar";
    }
    if (!pendingOtaUpdate && !otaReadyVersion && prefs.lastError && apkUpdateStatusEl) {
      apkUpdateStatusEl.innerHTML = `<span style="color:#f87171;">⚠️ Última tentativa: ${prefs.lastError}</span>`;
    }
  }

  function checkApkUpdates(manual) {
    if (!hasNativeUpdater) return;
    lastUpdateCheckAt = Date.now();
    window._updateCheckManual = !!manual;
    if (manual && apkUpdateStatusEl) {
      apkUpdateStatusEl.textContent = "🔄 Procurando novidades no GitHub Releases...";
    }
    const prefs = readUpdatePrefs();
    window.AndroidBridge.checkForUpdates(prefs.autoUpdate !== false);
  }

  window.onNativeUpdateCheck = function (jsonStr) {
    const manual = !!window._updateCheckManual;
    window._updateCheckManual = false;
    if (!jsonStr) {
      pendingOtaUpdate = null;
      if (!otaReadyVersion && btnInstallApkUpdate) btnInstallApkUpdate.style.display = "none";
      if (apkUpdateNotesEl) apkUpdateNotesEl.style.display = "none";
      if (manual && apkUpdateStatusEl && hasNativeUpdater) {
        const curName = window.AndroidBridge.getAppVersionName();
        const curCode = window.AndroidBridge.getAppVersionCode();
        apkUpdateStatusEl.textContent = `✓ Você já está na versão mais recente (v${curName} • Build ${curCode}).`;
      }
      return;
    }

    let info = null;
    try {
      info = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
    } catch (e) {
      return;
    }
    if (!info) return;

    pendingOtaUpdate = info;
    if (apkUpdateStatusEl) {
      apkUpdateStatusEl.innerHTML = `<span style="color:#34d399;font-weight:700;">🚀 Nova versão v${info.versionName} disponível (${info.source || "GitHub"})</span>`;
    }
    if (btnInstallApkUpdate) {
      btnInstallApkUpdate.style.display = "block";
      btnInstallApkUpdate.disabled = false;
      btnInstallApkUpdate.textContent = info.needsApkUpdate
        ? `🌐 Baixar APK v${info.versionName}`
        : `⚡ Atualizar para v${info.versionName}`;
    }
    if (apkUpdateNotesEl) {
      if (info.notes && String(info.notes).trim()) {
        apkUpdateNotesEl.style.display = "block";
        apkUpdateNotesEl.textContent = String(info.notes).trim();
      } else {
        apkUpdateNotesEl.style.display = "none";
      }
    }
    const prefs = readUpdatePrefs();
    if (info.needsApkUpdate || prefs.autoUpdate === false) {
      showToast(`🚀 Nova versão v${info.versionName} disponível! Abra "Sobre" para atualizar.`);
    }
  };

  window.onNativeUpdateReady = function (versionName) {
    otaReadyVersion = versionName;
    if (apkProgressWrap) apkProgressWrap.style.display = "none";
    if (apkUpdateStatusEl) {
      apkUpdateStatusEl.innerHTML = `<span style="color:#34d399;font-weight:700;">✅ v${versionName} baixada! Toque em "Aplicar agora" ou reabra o app.</span>`;
    }
    if (btnInstallApkUpdate) {
      btnInstallApkUpdate.style.display = "block";
      btnInstallApkUpdate.disabled = false;
      btnInstallApkUpdate.textContent = `⚡ Aplicar v${versionName} agora`;
    }
    showToast(`✅ v${versionName} pronta! Reabra o app ou toque em Sobre para aplicar.`);
  };

  window.onNativeUpdateProgress = function (pct) {
    if (apkProgressWrap) apkProgressWrap.style.display = "block";
    if (apkProgressBar) apkProgressBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    if (apkUpdateStatusEl) apkUpdateStatusEl.textContent = `📥 Baixando atualização OTA... ${pct}%`;
  };

  window.onNativeUpdateStatus = function (ok, msg) {
    if (apkProgressWrap) apkProgressWrap.style.display = "none";
    if (btnInstallApkUpdate) {
      btnInstallApkUpdate.disabled = false;
      btnInstallApkUpdate.textContent = pendingOtaUpdate ? `⚡ Atualizar para v${pendingOtaUpdate.versionName}` : "⚡ Atualizar agora";
    }
    if (ok) {
      if (apkUpdateStatusEl) apkUpdateStatusEl.innerHTML = `<span style="color:#34d399;font-weight:700;">✅ ${msg || "Atualizado!"}</span>`;
      showToast(`✅ ${msg || "BusRadar atualizado!"}`);
    } else {
      if (apkUpdateStatusEl) apkUpdateStatusEl.innerHTML = `<span style="color:#f87171;">⚠️ ${msg || "Falha ao atualizar"}</span>`;
      showToast(`⚠️ ${msg || "Falha ao atualizar"}`);
    }
  };

  window.onAppResume = function () {
    if (!hasNativeUpdater) return;
    renderUpdaterState();
    if (Date.now() - lastUpdateCheckAt > 1800000) {
      checkApkUpdates(false);
    }
  };

  if (hasNativeUpdater && apkUpdaterCard) {
    apkUpdaterCard.style.display = "block";
    if (autoUpdateRow) autoUpdateRow.style.display = "flex";
    const curVer = window.AndroidBridge.getAppVersionName();
    const curCode = window.AndroidBridge.getAppVersionCode();
    if (apkCurrentVerEl) apkCurrentVerEl.textContent = `v${curVer} (Build ${curCode})`;
    renderUpdaterState();

    if (chkAutoUpdate) {
      chkAutoUpdate.addEventListener("change", () => {
        const val = chkAutoUpdate.checked ? "true" : "false";
        window.AndroidBridge.setUpdatePref("auto_update", val);
        showToast(chkAutoUpdate.checked ? "⚡ Atualização automática (OTA) ativada!" : "Atualização automática desativada.");
      });
    }
    if (updaterGhInput) {
      updaterGhInput.addEventListener("change", () => {
        window.AndroidBridge.setUpdatePref("gh_repo", updaterGhInput.value.trim());
      });
    }
    if (btnCheckApkUpdate) {
      btnCheckApkUpdate.addEventListener("click", () => checkApkUpdates(true));
    }
    if (btnInstallApkUpdate) {
      btnInstallApkUpdate.addEventListener("click", () => {
        if (otaReadyVersion && typeof window.AndroidBridge.reloadApp === "function") {
          btnInstallApkUpdate.disabled = true;
          btnInstallApkUpdate.textContent = "⏳ Aplicando...";
          window.AndroidBridge.reloadApp();
          return;
        }
        if (!pendingOtaUpdate) return;
        if (pendingOtaUpdate.needsApkUpdate) {
          if (typeof window.AndroidBridge.openExternalUrl === "function" && pendingOtaUpdate.releaseUrl) {
            window.AndroidBridge.openExternalUrl(pendingOtaUpdate.releaseUrl);
          }
          return;
        }
        if (typeof window.AndroidBridge.applyOtaUpdate === "function") {
          btnInstallApkUpdate.disabled = true;
          btnInstallApkUpdate.textContent = "⏳ Atualizando...";
          if (apkProgressWrap) apkProgressWrap.style.display = "block";
          if (apkProgressBar) apkProgressBar.style.width = "10%";
          window.AndroidBridge.applyOtaUpdate(JSON.stringify(pendingOtaUpdate), true);
        }
      });
    }
    setTimeout(() => checkApkUpdates(false), 3000);
  }

  function maybeShowWhatsNew() {
    const atual = (window.AndroidBridge && typeof window.AndroidBridge.getAppVersionName === "function")
      ? window.AndroidBridge.getAppVersionName()
      : (VERSION_HISTORY[0] ? VERSION_HISTORY[0].version : "");
    const aboutVerLbl = document.getElementById("about-version-label");
    if (aboutVerLbl && atual) {
      aboutVerLbl.textContent = `Versão ${atual}`;
    }
    if (!atual) return;

    let last = "";
    try {
      last = localStorage.getItem("busradar_last_seen_version") || "";
      localStorage.setItem("busradar_last_seen_version", atual);
    } catch (e) {}

    const justUpdated = hasNativeUpdater ? (readUpdatePrefs().justUpdated || "") : "";
    if ((last && last !== atual) || justUpdated === atual) {
      const entry = VERSION_HISTORY.find((v) => v.version === atual) || VERSION_HISTORY[0];
      const modal = document.getElementById("whats-new-modal");
      const titleEl = document.getElementById("whats-new-title");
      const listEl = document.getElementById("whats-new-list");
      const okBtn = document.getElementById("btn-whats-new-ok");
      if (modal && listEl && entry) {
        if (titleEl) titleEl.textContent = `O que há de novo na v${atual}`;
        const notes = entry.notes || entry.highlights || [];
        listEl.innerHTML = notes.map((n) => `<li>${n}</li>`).join("");
        modal.style.display = "flex";
        if (okBtn) {
          okBtn.onclick = () => {
            modal.style.display = "none";
            if (hasNativeUpdater) {
              window.AndroidBridge.setUpdatePref("just_updated_ack", "1");
            }
          };
        }
      }
    }
  }
  maybeShowWhatsNew();

  function openAboutModal() {
    if (!aboutModal) return;
    if (chkShowTrensurbAbout) chkShowTrensurbAbout.checked = showTrensurb;
    if (chkDarkMap) chkDarkMap.checked = isDarkMapEnabled;
    if (hasNativeUpdater) renderUpdaterState();
    aboutModal.style.display = "flex";
    refreshAdbStatus();
  }

  // --- MODO NOTURNO NO MAPA (Opcional em Sobre) ---
  const chkDarkMap = document.getElementById("chk-dark-map");
  let isDarkMapEnabled = false;
  try {
    isDarkMapEnabled = localStorage.getItem("busradar_dark_map") === "1";
  } catch (e) {}
  document.body.classList.toggle("dark-map", isDarkMapEnabled);
  if (chkDarkMap) {
    chkDarkMap.checked = isDarkMapEnabled;
    chkDarkMap.addEventListener("change", () => {
      isDarkMapEnabled = chkDarkMap.checked;
      document.body.classList.toggle("dark-map", isDarkMapEnabled);
      try { localStorage.setItem("busradar_dark_map", isDarkMapEnabled ? "1" : "0"); } catch (e) {}
      showToast(isDarkMapEnabled ? "🌙 Modo noturno no mapa ativado!" : "☀️ Mapa claro restaurado.");
    });
  }

  // --- CATÁLOGO DE LINHAS SIU, BUSCA RÁPIDA (LUPA) E QUADRO DE HORÁRIOS ---
  let siuLinesCatalog = null;
  let siuLinesLoadingPromise = null;

  function parseSiuLinesResponse(data) {
    const out = [];
    const arr = Array.isArray(data && data.linhas) ? data.linhas : [];
    for (const item of arr) {
      if (item && typeof item === "object") {
        out.push(item);
      } else if (typeof item === "string") {
        const blocks = item.match(/\{[^}]+\}/g) || [];
        for (const blk of blocks) {
          try {
            const fixed = blk
              .replace(/'([^']*)'\s*:/g, '"$1":')
              .replace(/:\s*'([^']*)'/g, ':"$1"');
            const obj = JSON.parse(fixed);
            if (obj && (obj.cod || obj.sgl)) out.push(obj);
          } catch (e) {}
        }
      }
    }
    return out;
  }

  async function loadSiuLinesCatalog() {
    if (siuLinesCatalog && siuLinesCatalog.length > 0) return siuLinesCatalog;
    try {
      const cachedRaw = localStorage.getItem("busradar_siu_lines_v1");
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && Array.isArray(cached.items) && cached.items.length > 0 && Date.now() - (cached.ts || 0) < 24 * 3600 * 1000) {
          siuLinesCatalog = cached.items;
          return siuLinesCatalog;
        }
      }
    } catch (e) {}

    if (siuLinesLoadingPromise) return siuLinesLoadingPromise;
    siuLinesLoadingPromise = (async () => {
      try {
        const data = await smartFetch(`${SIU_BASE}/buscarLinhas/0/retornoJSON`, true);
        const parsed = parseSiuLinesResponse(data);
        if (parsed.length > 0) {
          siuLinesCatalog = parsed;
          try {
            localStorage.setItem("busradar_siu_lines_v1", JSON.stringify({ ts: Date.now(), items: parsed }));
          } catch (e) {}
        }
      } catch (e) {
        logMsg("Erro ao carregar catálogo SIU: " + e.message);
      } finally {
        siuLinesLoadingPromise = null;
      }
      return siuLinesCatalog || [];
    })();
    return siuLinesLoadingPromise;
  }

  async function resolveSiuLineCod(codeOrCod) {
    const clean = normLineCode(codeOrCod);
    if (!clean) return null;
    const cat = await loadSiuLinesCatalog();
    const hit = cat.find((l) => normLineCode(l.cod) === clean || normLineCode(l.sgl) === clean);
    return hit ? hit.cod : clean;
  }

  const scheduleModal = document.getElementById("schedule-modal");
  const btnCloseSchedule = document.getElementById("btn-close-schedule");
  const scheduleModalTitle = document.getElementById("schedule-modal-title");
  const scheduleModalSub = document.getElementById("schedule-modal-sub");
  const scheduleDayTabs = document.getElementById("schedule-day-tabs");
  const scheduleOriginTabs = document.getElementById("schedule-origin-tabs");
  const scheduleNextBanner = document.getElementById("schedule-next-banner");
  const scheduleGrid = document.getElementById("schedule-grid");

  let scheduleState = { qros: [], selectedDay: "", selectedOrigin: "TODAS" };

  if (btnCloseSchedule && scheduleModal) {
    btnCloseSchedule.addEventListener("click", () => {
      scheduleModal.style.display = "none";
    });
  }

  function timeStrToMinutes(hhmm) {
    const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})/);
    if (!m) return -1;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  }

  function pickDefaultTipoDia(days) {
    const dow = new Date().getDay();
    const want = dow === 0 ? "domingo" : (dow === 6 ? "sábado" : "útil");
    const found = days.find((d) => d.toLowerCase().includes(want) || (want === "sábado" && d.toLowerCase().includes("sabado")) || (want === "útil" && d.toLowerCase().includes("util")));
    return found || days[0] || "";
  }

  function renderScheduleModalView() {
    if (!scheduleGrid) return;
    const allDays = [...new Set(scheduleState.qros.map((q) => q.tipoDia || "Dia Útil"))];
    if (!allDays.includes(scheduleState.selectedDay)) {
      scheduleState.selectedDay = pickDefaultTipoDia(allDays);
    }

    if (scheduleDayTabs) {
      scheduleDayTabs.innerHTML = allDays.map((d) => `
        <button class="schedule-pill ${d === scheduleState.selectedDay ? "active" : ""}" data-sday="${d}">${d}</button>
      `).join("");
      scheduleDayTabs.querySelectorAll("[data-sday]").forEach((btn) => {
        btn.onclick = () => {
          scheduleState.selectedDay = btn.dataset.sday;
          scheduleState.selectedOrigin = "TODAS";
          renderScheduleModalView();
        };
      });
    }

    const dayRows = scheduleState.qros.filter((q) => (q.tipoDia || "Dia Útil") === scheduleState.selectedDay);
    const origins = ["TODAS", ...new Set(dayRows.map((q) => q.origem || "Terminal"))];
    if (!origins.includes(scheduleState.selectedOrigin)) {
      scheduleState.selectedOrigin = "TODAS";
    }

    if (scheduleOriginTabs) {
      scheduleOriginTabs.innerHTML = origins.map((o) => `
        <button class="schedule-pill ${o === scheduleState.selectedOrigin ? "active" : ""}" data-sorig="${o}">${o === "TODAS" ? "Todos os sentidos" : o}</button>
      `).join("");
      scheduleOriginTabs.querySelectorAll("[data-sorig]").forEach((btn) => {
        btn.onclick = () => {
          scheduleState.selectedOrigin = btn.dataset.sorig;
          renderScheduleModalView();
        };
      });
    }

    const filtered = dayRows
      .filter((q) => scheduleState.selectedOrigin === "TODAS" || (q.origem || "Terminal") === scheduleState.selectedOrigin)
      .sort((a, b) => timeStrToMinutes(a.horario) - timeStrToMinutes(b.horario));

    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    let firstUpcomingIdx = filtered.findIndex((q) => timeStrToMinutes(q.horario) >= nowMins);

    if (scheduleNextBanner) {
      if (firstUpcomingIdx >= 0) {
        const nxt = filtered[firstUpcomingIdx];
        const diff = timeStrToMinutes(nxt.horario) - nowMins;
        const diffLabel = diff === 0 ? "agora" : (diff < 60 ? `em ${diff} min` : `em ${Math.floor(diff / 60)}h${String(diff % 60).padStart(2, "0")}`);
        scheduleNextBanner.style.display = "block";
        scheduleNextBanner.textContent = `⏭️ Próxima saída: ${nxt.horario} (${diffLabel}) • ${nxt.origem || ""}`;
      } else if (filtered.length > 0) {
        scheduleNextBanner.style.display = "block";
        scheduleNextBanner.textContent = `🌙 Última saída do dia encerrada. Primeira saída: ${filtered[0].horario} (${filtered[0].origem || ""})`;
      } else {
        scheduleNextBanner.style.display = "none";
      }
    }

    if (filtered.length === 0) {
      scheduleGrid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--text-muted);padding:16px;font-size:0.78rem;">Nenhum horário encontrado para este filtro.</div>`;
      return;
    }

    scheduleGrid.innerHTML = filtered.map((q, idx) => {
      const m = timeStrToMinutes(q.horario);
      const isPast = m >= 0 && m < nowMins;
      const isNext = firstUpcomingIdx >= 0 && (idx === firstUpcomingIdx || idx === firstUpcomingIdx + 1);
      const origShort = scheduleState.selectedOrigin === "TODAS" && q.origem ? `<div style="font-size:0.58rem;color:#94a3b8;font-weight:600;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${q.origem}</div>` : "";
      return `<div class="schedule-time-chip ${isPast ? "past" : ""} ${isNext ? "next" : ""}" ${idx === firstUpcomingIdx ? 'id="schedule-first-next"' : ""}>${q.horario}${origShort}</div>`;
    }).join("");

    setTimeout(() => {
      const el = document.getElementById("schedule-first-next");
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  }

  async function openLineScheduleModal(lineCode, lineName = "") {
    if (!scheduleModal) return;
    const clean = normLineCode(lineCode);
    if (scheduleModalTitle) scheduleModalTitle.textContent = `Horários • Linha ${clean || lineCode}`;
    if (scheduleModalSub) scheduleModalSub.textContent = lineName || "Consultando tabela oficial SIU...";
    if (scheduleDayTabs) scheduleDayTabs.innerHTML = "";
    if (scheduleOriginTabs) scheduleOriginTabs.innerHTML = "";
    if (scheduleNextBanner) scheduleNextBanner.style.display = "none";
    if (scheduleGrid) scheduleGrid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--accent-light);padding:20px;font-size:0.8rem;">🔄 Carregando quadro de horários...</div>`;
    scheduleModal.style.display = "flex";

    try {
      const cod = await resolveSiuLineCod(lineCode);
      const data = await smartFetch(`${SIU_BASE}/retornaQroLinha/${cod}/0/retornoJSON`, true);
      const qros = Array.isArray(data && data.qros) ? data.qros : [];
      if (qros.length === 0) {
        if (scheduleGrid) scheduleGrid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--text-muted);padding:18px;font-size:0.78rem;">Quadro de horários não disponível para a linha ${clean || lineCode} na API SIU.</div>`;
        return;
      }
      scheduleState = { qros, selectedDay: "", selectedOrigin: "TODAS" };
      if (scheduleModalSub) scheduleModalSub.textContent = `${lineName || "Linha " + clean} • ${qros.length} horários oficiais`;
      renderScheduleModalView();
    } catch (e) {
      if (scheduleGrid) scheduleGrid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:#f87171;padding:18px;font-size:0.78rem;">Erro ao consultar horários: ${e.message}</div>`;
    }
  }
  window.openLineSchedule = openLineScheduleModal;

  async function fetchNextScheduledDeparture(lineCode) {
    try {
      const cod = await resolveSiuLineCod(lineCode);
      if (!cod) return null;
      const data = await smartFetch(`${SIU_BASE}/retornaQroLinha/${cod}/0/retornoJSON`, true);
      const qros = Array.isArray(data && data.qros) ? data.qros : [];
      if (qros.length === 0) return null;
      const allDays = [...new Set(qros.map((q) => q.tipoDia || "Dia Útil"))];
      const todayType = pickDefaultTipoDia(allDays);
      const todayRows = qros
        .filter((q) => (q.tipoDia || "Dia Útil") === todayType)
        .sort((a, b) => timeStrToMinutes(a.horario) - timeStrToMinutes(b.horario));
      const now = new Date();
      const nowMins = now.getHours() * 60 + now.getMinutes();
      return todayRows.find((q) => timeStrToMinutes(q.horario) >= nowMins) || todayRows[0] || null;
    } catch (e) {
      return null;
    }
  }

  // --- ACESSO RÁPIDO & LUPA NO TOPO (Salvos, Ônibus ao vivo, Linhas SIU e Endereços) ---
  const btnQuickSearch = document.getElementById("btn-quick-search");
  const btnMapQuickSaved = document.getElementById("btn-map-quick-saved");
  const quickSearchModal = document.getElementById("quick-search-modal");
  const btnCloseQuickSearch = document.getElementById("btn-close-quick-search");
  const quickSearchInput = document.getElementById("quick-search-input");
  const btnQuickSearchAddr = document.getElementById("btn-quick-search-addr");
  const quickSearchStatus = document.getElementById("quick-search-status");
  const quickSearchResults = document.getElementById("quick-search-results");
  const quickSearchTabsWrap = document.getElementById("quick-search-tabs");
  let quickSearchActiveTab = "saved";

  function jumpToBusOnMap(v) {
    if (!v) return;
    if (quickSearchModal) quickSearchModal.style.display = "none";
    const lat = parseFloat(v.lat);
    const lng = parseFloat(v.long !== undefined ? v.long : v.lng);
    if (map && !isNaN(lat) && !isNaN(lng)) {
      map.setView(lat, lng, 16);
    }
    selectBus(v, v.codIti);
  }

  function findLiveBusForLine(lineCode) {
    const clean = normLineCode(lineCode);
    if (!clean) return null;
    const ref = userCoords || (map ? map.getCenter() : CANOAS_CENTRO);
    let best = null;
    let bestDist = Infinity;
    for (const v of persistentVehicleStore.values()) {
      const vCode = normLineCode((v.descricao || v.sgLin || "").split(/[\s-]/)[0]);
      if (vCode === clean || String(v.descricao || "").toUpperCase().includes(clean)) {
        const d = calcDistanceMeters(ref.lat, ref.lng, v.lat, v.long);
        if (d < bestDist) {
          bestDist = d;
          best = v;
        }
      }
    }
    return best;
  }

  async function traceLineFromSearch(lineObj) {
    if (quickSearchModal) quickSearchModal.style.display = "none";
    const clean = normLineCode(lineObj.sgl || lineObj.cod);
    showToast(`🔄 Buscando traçado da linha ${clean}...`);
    const iti = await resolveItineraryForStopLine(clean, lineObj.cod, null, null);
    if (iti) {
      await window.toggleRoute(iti, clean, lineObj.nom || "", false);
      switchTab("tab-bus", false);
      updateMinimizedPill(`🚌 Linha ${clean} traçada • toque p/ detalhes`);
    } else {
      showToast(`Linha ${clean} sem traçado GPS ativo agora. Abrindo horários...`);
      openLineScheduleModal(lineObj.cod || clean, lineObj.nom || "");
    }
  }

  function appendQuickSectionLabel(text) {
    const lbl = document.createElement("div");
    lbl.className = "quick-search-section-label";
    lbl.textContent = text;
    quickSearchResults.appendChild(lbl);
  }

  function appendSavedStopQuickRow(s) {
    const row = document.createElement("div");
    row.className = "quick-search-item";
    const shortDesc = (s.desc || `Parada ${s.cod}`).split("-")[0].trim();
    row.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:0.84rem;font-weight:800;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">⭐ ${shortDesc}</div>
        <div style="font-size:0.68rem;color:var(--text-muted);">Parada salva • Cód: ${s.cod}</div>
      </div>
      <div style="display:flex;gap:5px;flex-shrink:0;">
        <button class="btn-small qs-go-stop" style="background:#2563eb;color:#fff;font-weight:700;">📍 Ver no mapa</button>
      </div>
    `;
    row.querySelector(".qs-go-stop").onclick = () => {
      if (quickSearchModal) quickSearchModal.style.display = "none";
      const sLat = parseFloat(s.y !== undefined ? s.y : s.lat);
      const sLng = parseFloat(s.x !== undefined ? s.x : s.lng);
      if (map && !isNaN(sLat) && !isNaN(sLng)) {
        map.setView(sLat, sLng, 16);
      }
      selectStop(s, false);
    };
    quickSearchResults.appendChild(row);
  }

  function appendSavedLineQuickRow(l) {
    const row = document.createElement("div");
    row.className = "quick-search-item";
    const liveBus = findLiveBusForLine(l.code);
    const isTracked = l.codIti && activeRoutes.has(parseInt(l.codIti, 10));
    row.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:0.84rem;font-weight:800;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">⭐ ${l.code} - ${l.name || ""}</div>
        <div style="font-size:0.68rem;color:var(--text-muted);">${liveBus ? `🚌 Ônibus ${liveBus.numVeicGestor || ""} em circulação` : "Linha salva"}</div>
      </div>
      <div style="display:flex;gap:4px;flex-shrink:0;">
        ${liveBus ? `<button class="btn-small qs-find-bus" style="background:#f59e0b;color:#111827;font-weight:800;">🚌 Achar</button>` : ""}
        <button class="btn-small qs-sched" style="background:rgba(59,130,246,0.2);color:#93c5fd;">🕒</button>
        ${l.codIti ? `<button class="btn-small qs-trace ${isTracked ? "active" : ""}" style="background:#10b981;color:#fff;font-weight:700;">${isTracked ? "✕" : "🛣️ Traçar"}</button>` : ""}
      </div>
    `;
    const findBtn = row.querySelector(".qs-find-bus");
    if (findBtn && liveBus) findBtn.onclick = () => jumpToBusOnMap(liveBus);
    row.querySelector(".qs-sched").onclick = () => openLineScheduleModal(l.code, l.name || "");
    const traceBtn = row.querySelector(".qs-trace");
    if (traceBtn && l.codIti) {
      traceBtn.onclick = async () => {
        if (quickSearchModal) quickSearchModal.style.display = "none";
        await window.toggleRoute(l.codIti, l.code, l.name || "", false);
      };
    }
    quickSearchResults.appendChild(row);
  }

  function appendLiveBusQuickRow(v, distMeters) {
    const row = document.createElement("div");
    row.className = "quick-search-item";
    const code = normLineCode((v.descricao || v.sgLin || "").split(/[\s-]/)[0]) || v.codIti || "";
    const distLabel = distMeters < 1000 ? `${Math.round(distMeters)}m` : `${(distMeters / 1000).toFixed(1)} km`;
    row.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:0.84rem;font-weight:800;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">🚌 ${v.descricao || `Linha ${code}`}</div>
        <div style="font-size:0.68rem;color:var(--text-muted);display:flex;align-items:center;gap:6px;margin-top:2px;">
          <span>Pref: <b>${v.numVeicGestor || v.veic || "--"}</b> • ${distLabel}</span>
          ${getVehicleSignalBadgeHtml(v)}
        </div>
      </div>
      <button class="btn-small qs-bus-go" style="background:#2563eb;color:#fff;font-weight:700;">📍 Achar</button>
    `;
    row.querySelector(".qs-bus-go").onclick = () => jumpToBusOnMap(v);
    quickSearchResults.appendChild(row);
  }

  function appendSiuLineQuickRow(l) {
    const clean = normLineCode(l.sgl || l.cod);
    const liveBus = findLiveBusForLine(clean);
    const row = document.createElement("div");
    row.className = "quick-search-item";
    row.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:0.84rem;font-weight:800;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">🚌 ${clean}</div>
        <div style="font-size:0.7rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${l.nom || ""}</div>
      </div>
      <div style="display:flex;gap:4px;flex-shrink:0;">
        ${liveBus ? `<button class="btn-small qs-btn-findbus" style="background:#f59e0b;color:#111827;font-weight:800;" title="Ir para ônibus ao vivo">🚌</button>` : ""}
        <button class="btn-small qs-btn-sched" style="background:rgba(59,130,246,0.2);border-color:#3b82f6;color:#93c5fd;">🕒</button>
        <button class="btn-small qs-btn-trace" style="background:#10b981;color:#fff;font-weight:700;">🛣️ Traçar</button>
      </div>
    `;
    const findBtn = row.querySelector(".qs-btn-findbus");
    if (findBtn && liveBus) findBtn.onclick = () => jumpToBusOnMap(liveBus);
    row.querySelector(".qs-btn-sched").onclick = () => openLineScheduleModal(l.cod || clean, l.nom || "");
    row.querySelector(".qs-btn-trace").onclick = () => traceLineFromSearch(l);
    quickSearchResults.appendChild(row);
  }

  async function renderQuickSearchLines(query) {
    if (!quickSearchResults) return;
    const rawQ = String(query || "").trim();
    const q = rawQ.toUpperCase();
    const qNorm = normLineCode(q);
    const favs = getFavorites();
    const presets = getCommutePresets();
    const refCoords = userCoords || (map ? map.getCenter() : CANOAS_CENTRO);

    quickSearchResults.innerHTML = "";

    // Busca unificada quando usuário digita texto (Paradas salvas + Linhas salvas + Ônibus ao vivo + Catálogo SIU)
    if (q) {
      const cat = await loadSiuLinesCatalog();
      const matchedStops = (favs.stops || []).filter((s) =>
        String(s.desc || "").toUpperCase().includes(q) || String(s.cod || "").includes(q)
      );
      const matchedFavLines = (favs.lines || []).filter((l) =>
        normLineCode(l.code).includes(qNorm) || String(l.name || "").toUpperCase().includes(q)
      );
      const matchedBuses = [...persistentVehicleStore.values()]
        .filter((v) => {
          const pref = String(v.numVeicGestor || v.veic || "").toUpperCase();
          const desc = String(v.descricao || v.sgLin || "").toUpperCase();
          return pref.includes(q) || desc.includes(q) || (qNorm && normLineCode(desc).includes(qNorm));
        })
        .map((v) => ({ v, d: calcDistanceMeters(refCoords.lat, refCoords.lng, v.lat, v.long) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 8);

      const scoredSiu = [];
      for (const l of cat) {
        const cod = normLineCode(l.cod);
        const sgl = normLineCode(l.sgl);
        const nom = String(l.nom || "").toUpperCase();
        let score = 0;
        if (cod === qNorm || sgl === qNorm) score = 100;
        else if (cod.startsWith(qNorm) || sgl.startsWith(qNorm)) score = 70;
        else if (cod.includes(qNorm) || sgl.includes(qNorm)) score = 45;
        else if (nom.includes(q)) score = 30;
        if (score > 0) {
          if (String(l.codcid) === "12") score += 15;
          scoredSiu.push({ l, score });
        }
      }
      scoredSiu.sort((a, b) => b.score - a.score);
      const topSiu = scoredSiu.slice(0, 14);

      if (matchedStops.length > 0) {
        appendQuickSectionLabel("⭐ Paradas Salvas");
        matchedStops.forEach(appendSavedStopQuickRow);
      }
      if (matchedFavLines.length > 0) {
        appendQuickSectionLabel("⭐ Linhas Salvas");
        matchedFavLines.forEach(appendSavedLineQuickRow);
      }
      if (matchedBuses.length > 0) {
        appendQuickSectionLabel("🚌 Ônibus em Circulação");
        matchedBuses.forEach(({ v, d }) => appendLiveBusQuickRow(v, d));
      }
      if (topSiu.length > 0) {
        appendQuickSectionLabel("📋 Todas as Linhas SIU");
        topSiu.forEach(({ l }) => appendSiuLineQuickRow(l));
      }

      const totalHits = matchedStops.length + matchedFavLines.length + matchedBuses.length + topSiu.length;
      if (quickSearchStatus) {
        quickSearchStatus.textContent = totalHits > 0
          ? `${totalHits} resultado(s) encontrados — toque para ir direto no mapa`
          : `Nada encontrado para "${rawQ}". Toque em "📍 Rua" para buscar endereço.`;
      }
      return;
    }

    // Sem filtro de texto: renderiza a aba selecionada (⭐ Salvos | 🚌 Ônibus | 📋 Linhas)
    if (quickSearchActiveTab === "saved") {
      const stopCount = (favs.stops || []).length;
      const lineCount = (favs.lines || []).length;
      const hasCommute = (presets.home && presets.home.stopCod) || (presets.work && presets.work.stopCod);

      if (quickSearchStatus) {
        quickSearchStatus.textContent = (stopCount + lineCount > 0 || hasCommute)
          ? "Toque em qualquer item salvo para localizar ou traçar sem abrir o painel."
          : "Nenhuma parada ou linha salva ainda. Toque em uma parada ou ônibus e escolha ⭐ Salvar.";
      }

      if (hasCommute) {
        appendQuickSectionLabel("⚡ Trajetos Rápidos");
        ["home", "work"].forEach((key) => {
          const p = presets[key];
          if (!p || !p.stopCod) return;
          const row = document.createElement("div");
          row.className = "quick-search-item";
          row.innerHTML = `
            <div style="min-width:0;flex:1;">
              <div style="font-size:0.84rem;font-weight:800;color:#fff;">${key === "home" ? "🏠 Ir para Casa" : "💼 Ir para Trabalho"}</div>
              <div style="font-size:0.68rem;color:var(--text-muted);">${(p.stopDesc || `Parada ${p.stopCod}`).split("-")[0].trim()} • ${(p.lines || []).join(", ") || "Todas"}</div>
            </div>
            <button class="btn-small" style="background:#10b981;color:#fff;font-weight:800;">🛣️ Traçar</button>
          `;
          row.onclick = () => {
            if (quickSearchModal) quickSearchModal.style.display = "none";
            refreshCommutePresetLive(key, true);
          };
          quickSearchResults.appendChild(row);
        });
      }

      if (stopCount > 0) {
        appendQuickSectionLabel(`🚏 Paradas Salvas (${stopCount})`);
        favs.stops.forEach(appendSavedStopQuickRow);
      }
      if (lineCount > 0) {
        appendQuickSectionLabel(`🚌 Linhas Salvas (${lineCount})`);
        favs.lines.forEach(appendSavedLineQuickRow);
      }
      return;
    }

    if (quickSearchActiveTab === "buses") {
      const buses = [...persistentVehicleStore.values()]
        .map((v) => ({ v, d: calcDistanceMeters(refCoords.lat, refCoords.lng, v.lat, v.long) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 25);
      if (quickSearchStatus) {
        quickSearchStatus.textContent = buses.length > 0
          ? `${persistentVehicleStore.size} ônibus na memória (mais próximos primeiro) • toque para localizar`
          : "Nenhum ônibus capturado ainda. Mova o mapa ou toque em 🔄.";
      }
      buses.forEach(({ v, d }) => appendLiveBusQuickRow(v, d));
      return;
    }

    // Aba 📋 Linhas
    const cat = await loadSiuLinesCatalog();
    if (quickSearchStatus) {
      quickSearchStatus.textContent = `${cat.length} linhas carregadas. Digite o número ou nome acima, ou escolha uma linha abaixo:`;
    }
    if ((favs.lines || []).length > 0) {
      appendQuickSectionLabel("⭐ Suas Linhas Salvas");
      favs.lines.forEach(appendSavedLineQuickRow);
    }
    const canoasSample = cat.filter((l) => String(l.codcid) === "12").slice(0, 12);
    if (canoasSample.length > 0) {
      appendQuickSectionLabel("📋 Linhas de Canoas (SIU)");
      canoasSample.forEach(appendSiuLineQuickRow);
    }
  }

  function openQuickSearchModal(tab = "saved", focusInput = true) {
    if (!quickSearchModal) return;
    quickSearchActiveTab = tab;
    if (quickSearchTabsWrap) {
      quickSearchTabsWrap.querySelectorAll("[data-qstab]").forEach((b) => {
        b.classList.toggle("active", b.dataset.qstab === tab);
      });
    }
    quickSearchModal.style.display = "flex";
    if (quickSearchInput) {
      quickSearchInput.value = "";
      if (focusInput) {
        setTimeout(() => quickSearchInput.focus(), 60);
      }
    }
    renderQuickSearchLines("");
  }

  if (quickSearchTabsWrap) {
    quickSearchTabsWrap.querySelectorAll("[data-qstab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        quickSearchActiveTab = btn.dataset.qstab || "saved";
        quickSearchTabsWrap.querySelectorAll("[data-qstab]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        renderQuickSearchLines(quickSearchInput ? quickSearchInput.value : "");
      });
    });
  }

  if (btnMapQuickSaved) {
    btnMapQuickSaved.addEventListener("click", () => openQuickSearchModal("saved", false));
  }

  async function searchAddressQuick(query) {
    const q = String(query || "").trim();
    if (q.length < 3 || !quickSearchResults) {
      showToast("Digite pelo menos 3 letras para buscar rua ou bairro.");
      return;
    }
    if (quickSearchStatus) quickSearchStatus.textContent = `🔄 Buscando endereço "${q}"...`;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=br&q=${encodeURIComponent(q + ", Canoas, RS")}`;
      const res = await fetch(url);
      let items = await res.json();
      if (!items || items.length === 0) {
        const res2 = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=br&q=${encodeURIComponent(q + ", RS")}`);
        items = await res2.json();
      }
      if (!items || items.length === 0) {
        if (quickSearchStatus) quickSearchStatus.textContent = `Nenhum endereço encontrado para "${q}".`;
        return;
      }
      if (quickSearchStatus) quickSearchStatus.textContent = `📍 ${items.length} local(is) encontrado(s) — toque para ir no mapa:`;
      quickSearchResults.innerHTML = "";
      items.forEach((it) => {
        const lat = parseFloat(it.lat);
        const lng = parseFloat(it.lon);
        const row = document.createElement("div");
        row.className = "quick-search-item";
        row.style.cursor = "pointer";
        row.innerHTML = `
          <div style="min-width:0;flex:1;">
            <div style="font-size:0.8rem;font-weight:700;color:#fff;">📍 ${it.display_name.split(",").slice(0, 2).join(",")}</div>
            <div style="font-size:0.68rem;color:var(--text-muted);">${it.display_name.split(",").slice(2, 4).join(",")}</div>
          </div>
          <button class="btn-small" style="background:#2563eb;color:#fff;">Ir</button>
        `;
        row.onclick = () => {
          if (quickSearchModal) quickSearchModal.style.display = "none";
          if (map && !isNaN(lat) && !isNaN(lng)) {
            map.setView(lat, lng, 16);
            showToast(`📍 Centralizado em ${it.display_name.split(",")[0]}`);
          }
        };
        quickSearchResults.appendChild(row);
      });
    } catch (e) {
      if (quickSearchStatus) quickSearchStatus.textContent = "Erro ao consultar endereço.";
    }
  }

  if (btnQuickSearch) {
    btnQuickSearch.addEventListener("click", () => openQuickSearchModal("saved", true));
  }
  if (btnCloseQuickSearch && quickSearchModal) {
    btnCloseQuickSearch.addEventListener("click", () => {
      quickSearchModal.style.display = "none";
    });
  }
  if (quickSearchInput) {
    let qsDebounce = null;
    quickSearchInput.addEventListener("input", () => {
      clearTimeout(qsDebounce);
      qsDebounce = setTimeout(() => renderQuickSearchLines(quickSearchInput.value), 120);
    });
    quickSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const val = quickSearchInput.value.trim();
        if (val && quickSearchResults && quickSearchResults.children.length === 0) {
          searchAddressQuick(val);
        }
      }
    });
  }
  if (btnQuickSearchAddr) {
    btnQuickSearchAddr.addEventListener("click", () => {
      if (quickSearchInput) searchAddressQuick(quickSearchInput.value);
    });
  }

  // --- ALARMES DE EMBARQUE, ÔNIBUS E DESEMBARQUE COM NOTIFICAÇÃO NATIVA ---
  const activeAlarmBanner = document.getElementById("active-alarm-banner");
  const btnAlarmStop = document.getElementById("btn-alarm-stop");
  let activeTripAlarm = null;

  function ensureNativeNotifPerm() {
    if (window.AndroidBridge && typeof window.AndroidBridge.hasNotificationPermission === "function" && !window.AndroidBridge.hasNotificationPermission()) {
      window.AndroidBridge.requestNotificationPermission();
    }
  }

  function renderActiveAlarmBanner() {
    if (!activeAlarmBanner) return;
    if (!activeTripAlarm) {
      activeAlarmBanner.style.display = "none";
      return;
    }
    activeAlarmBanner.style.display = "flex";
    const statusLabel = activeTripAlarm.statusText || "Monitorando...";
    const icon = activeTripAlarm.type === "alighting" ? "🛑" : (activeTripAlarm.type === "bus" ? "🚌" : "🔔");
    const minsChip = (activeTripAlarm.type === "boarding" || activeTripAlarm.type === "bus")
      ? `<button id="btn-cycle-alarm-mins" class="alarm-mins-btn" title="Toque para mudar antecedência">⏱️ ≤${activeTripAlarm.thresholdMins}m</button>`
      : "";
    activeAlarmBanner.innerHTML = `
      <span style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${icon} ${activeTripAlarm.label} • ${statusLabel}</span>
      ${minsChip}
      <button id="btn-cancel-trip-alarm">✕ Parar</button>
    `;
    const minsBtn = document.getElementById("btn-cycle-alarm-mins");
    if (minsBtn) {
      minsBtn.onclick = () => {
        const nextM = cycleAlarmThresholdMins();
        showToast(`⏱️ Alarme ajustado para avisar quando faltar ≤${nextM} min.`);
      };
    }
    const cancelBtn = document.getElementById("btn-cancel-trip-alarm");
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        activeTripAlarm = null;
        if (btnAlarmBus) {
          btnAlarmBus.classList.remove("active");
          btnAlarmBus.textContent = "🔔 Avisar";
        }
        renderActiveAlarmBanner();
        showToast("Alarme cancelado.");
      };
    }
  }

  function startBoardingAlarm(stopCod, stopDesc, linesList = [], thresholdMins = getAlarmThresholdMins(), stopLat = null, stopLng = null) {
    ensureNativeNotifPerm();
    const normLines = (linesList || []).map((l) => normLineCode(l)).filter(Boolean);
    const lineTag = normLines.length > 0 ? `(${normLines.join(", ")})` : "(qualquer linha)";
    activeTripAlarm = {
      type: "boarding",
      stopCod: String(stopCod),
      stopLat: stopLat !== null && stopLat !== undefined && !isNaN(parseFloat(stopLat)) ? parseFloat(stopLat) : null,
      stopLng: stopLng !== null && stopLng !== undefined && !isNaN(parseFloat(stopLng)) ? parseFloat(stopLng) : null,
      label: `Embarque ${String(stopDesc || "Parada " + stopCod).split("-")[0].trim()} ${lineTag}`,
      lines: normLines,
      thresholdMins,
      statusText: `avisa a ≤${thresholdMins} min`,
      triggered: false
    };
    renderActiveAlarmBanner();
    playProximityChime();
    showToast(`🔔 Alarme de embarque ligado! Aviso com notificação a ≤${thresholdMins} min.`);
    checkActiveTripAlarm();
  }

  window.setAlightingAlarm = function (stopCod, stopDesc, lat, lng) {
    if (activeTripAlarm && activeTripAlarm.type === "alighting" && String(activeTripAlarm.stopCod) === String(stopCod)) {
      activeTripAlarm = null;
      renderActiveAlarmBanner();
      showToast("Alarme de desembarque desativado.");
      return;
    }
    ensureNativeNotifPerm();
    activeTripAlarm = {
      type: "alighting",
      stopCod: String(stopCod),
      lat: parseFloat(lat),
      lng: parseFloat(lng),
      label: `Descer em ${stopDesc || "Parada " + stopCod}`,
      statusText: "acompanhando seu GPS",
      triggered: false
    };
    renderActiveAlarmBanner();
    playProximityChime();
    showToast(`🛑 Alarme de desembarque ativado para ${stopDesc || "Parada " + stopCod}!`);
    checkActiveTripAlarm();
  };

  if (btnAlarmStop) {
    btnAlarmStop.addEventListener("click", () => {
      if (!currentSelectedStop) return;
      if (activeTripAlarm && activeTripAlarm.type === "boarding" && String(activeTripAlarm.stopCod) === String(currentSelectedStop.cod)) {
        activeTripAlarm = null;
        renderActiveAlarmBanner();
        showToast("Alarme de embarque desativado.");
        return;
      }
      const lines = selectedLineAtStopCode ? [selectedLineAtStopCode] : [];
      const sLat = currentSelectedStop.y !== undefined ? currentSelectedStop.y : currentSelectedStop.lat;
      const sLng = currentSelectedStop.x !== undefined ? currentSelectedStop.x : currentSelectedStop.lng;
      startBoardingAlarm(currentSelectedStop.cod, currentSelectedStop.desc, lines, getAlarmThresholdMins(), sLat, sLng);
    });
  }

  async function checkActiveTripAlarm() {
    if (!activeTripAlarm || activeTripAlarm.triggered) return;
    if (activeTripAlarm.type === "bus") {
      let veic = persistentVehicleStore.get(activeTripAlarm.busId);
      if (!veic && activeTripAlarm.codIti) {
        const list = routeVehiclesMap.get(parseInt(activeTripAlarm.codIti, 10)) || [];
        veic = list.find((v) => String(v.numVeicGestor || v.veic || "") === String(activeTripAlarm.busId));
      }
      if (!veic) {
        activeTripAlarm.statusText = "buscando sinal do ônibus...";
        renderActiveAlarmBanner();
        return;
      }
      const vLat = parseFloat(veic.lat);
      const vLng = parseFloat(veic.long !== undefined ? veic.long : veic.lng);
      const distM = Math.round(calcDistanceMeters(vLat, vLng, activeTripAlarm.targetLat, activeTripAlarm.targetLng));
      const estMins = Math.max(0, Math.round(distM / 350));
      const distStr = distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${distM}m`;
      activeTripAlarm.statusText = `~${estMins} min (${distStr})`;
      renderActiveAlarmBanner();

      if (estMins <= activeTripAlarm.thresholdMins && distM <= activeTripAlarm.thresholdMins * 380) {
        activeTripAlarm.triggered = true;
        playProximityChime();
        const alertMsg = `Ônibus ${activeTripAlarm.busId}${activeTripAlarm.lineCode ? " (" + activeTripAlarm.lineCode + ")" : ""} a ~${estMins} min (${distStr}) de ${activeTripAlarm.targetLabel}!`;
        showToast(`🔔 ALARME: ${alertMsg}`);
        if (window.AndroidBridge && typeof window.AndroidBridge.showNotification === "function") {
          window.AndroidBridge.showNotification(4101, "🚌 Ônibus chegando!", alertMsg);
        }
        activeTripAlarm = null;
        if (btnAlarmBus) {
          btnAlarmBus.classList.remove("active");
          btnAlarmBus.textContent = "🔔 Avisar";
        }
        renderActiveAlarmBanner();
      }
    } else if (activeTripAlarm.type === "boarding") {
      try {
        const fcUrl = `${SIU_BASE}/V3/buscarPrevisoes/${activeTripAlarm.stopCod}/false/0/POA/retornoJSON`;
        const data = await smartFetch(fcUrl, true);
        let prevs = (data.previsoes || []).filter((p) => !String(p.prev || "").toUpperCase().includes("SAÍDA"));
        if (activeTripAlarm.lines && activeTripAlarm.lines.length > 0) {
          prevs = prevs.filter((p) => activeTripAlarm.lines.includes(normLineCode(p.sgLin)));
        }
        prevs.sort((a, b) => parseForecastMinutes(a.prev) - parseForecastMinutes(b.prev));
        if (prevs.length > 0) {
          const first = prevs[0];
          const mins = parseForecastMinutes(first.prev);
          const line = normLineCode(first.sgLin);
          activeTripAlarm.statusText = `Próx: ${line} (${first.prev})`;
          renderActiveAlarmBanner();

          // Conferência cruzada pela posição GPS do veículo para evitar disparo precoce da API
          let tooFarByGps = false;
          if (first.numVeicGestor && activeTripAlarm.stopLat !== null && activeTripAlarm.stopLng !== null) {
            const stored = persistentVehicleStore.get(String(first.numVeicGestor));
            if (stored && !isNaN(stored.lat) && !isNaN(stored.long)) {
              const distM = calcDistanceMeters(stored.lat, stored.long, activeTripAlarm.stopLat, activeTripAlarm.stopLng);
              if (distM > Math.max(1200, activeTripAlarm.thresholdMins * 600)) {
                tooFarByGps = true;
              }
            }
          }

          if (mins <= activeTripAlarm.thresholdMins && !tooFarByGps) {
            activeTripAlarm.triggered = true;
            playProximityChime();
            const msg = `Linha ${line} chegando na parada (${first.prev})!`;
            showToast(`🔔 EMBARQUE: ${msg}`);
            if (window.AndroidBridge && typeof window.AndroidBridge.showNotification === "function") {
              window.AndroidBridge.showNotification(4102, "🚌 Seu ônibus está chegando!", msg);
            }
            activeTripAlarm = null;
            renderActiveAlarmBanner();
          }
        } else {
          activeTripAlarm.statusText = "aguardando ônibus no GPS...";
          renderActiveAlarmBanner();
        }
      } catch (e) {}
    } else if (activeTripAlarm.type === "alighting" && userCoords && !isNaN(activeTripAlarm.lat) && !isNaN(activeTripAlarm.lng)) {
      const dist = Math.round(calcDistanceMeters(userCoords.lat, userCoords.lng, activeTripAlarm.lat, activeTripAlarm.lng));
      activeTripAlarm.statusText = dist >= 1000 ? `faltam ${(dist / 1000).toFixed(1)} km` : `faltam ${dist}m`;
      renderActiveAlarmBanner();
      if (dist <= 220) {
        activeTripAlarm.triggered = true;
        playProximityChime();
        const msg = `Você está a ${dist}m da parada (${activeTripAlarm.label.replace("Descer em ", "")})!`;
        showToast(`🛑 DESEMBARQUE: ${msg}`);
        if (window.AndroidBridge && typeof window.AndroidBridge.showNotification === "function") {
          window.AndroidBridge.showNotification(4103, "🛑 Prepare-se para descer!", msg);
        }
        activeTripAlarm = null;
        renderActiveAlarmBanner();
      }
    }
  }

  // --- MODO CASA / TRABALHO MULTI-LINHA (1 TOQUE) ---
  const commuteConfigModal = document.getElementById("commute-config-modal");
  const btnCloseCommuteCfg = document.getElementById("btn-close-commute-cfg");
  const commuteCfgIcon = document.getElementById("commute-cfg-icon");
  const commuteCfgTitle = document.getElementById("commute-cfg-title");
  const commuteCfgStop = document.getElementById("commute-cfg-stop");
  const commuteCfgLines = document.getElementById("commute-cfg-lines");
  const btnSaveCommuteCfg = document.getElementById("btn-save-commute-cfg");
  const btnClearCommuteCfg = document.getElementById("btn-clear-commute-cfg");

  let editingCommuteKey = "home";

  function getCommutePresets() {
    try {
      const raw = localStorage.getItem("busradar_commute_presets");
      return raw ? JSON.parse(raw) : { home: null, work: null };
    } catch (e) {
      return { home: null, work: null };
    }
  }

  function saveCommutePresets(data) {
    try {
      localStorage.setItem("busradar_commute_presets", JSON.stringify(data));
    } catch (e) {}
  }

  function openCommuteConfig(key) {
    editingCommuteKey = key;
    const presets = getCommutePresets();
    const cur = presets[key] || null;
    if (commuteCfgIcon) commuteCfgIcon.textContent = key === "home" ? "🏠" : "💼";
    if (commuteCfgTitle) commuteCfgTitle.textContent = key === "home" ? "Configurar: Ir para Casa" : "Configurar: Ir para Trabalho";

    // Coleta paradas candidatas: salvas + selecionada + paradas próximas no mapa
    const stopOptions = new Map();
    if (cur && cur.stopCod) {
      stopOptions.set(String(cur.stopCod), { cod: String(cur.stopCod), desc: cur.stopDesc || `Parada ${cur.stopCod}`, lat: cur.stopLat, lng: cur.stopLng });
    }
    (getFavorites().stops || []).forEach((s) => {
      stopOptions.set(String(s.cod), { cod: String(s.cod), desc: s.desc || `Parada ${s.cod}`, lat: s.y || s.lat, lng: s.x || s.lng });
    });
    if (currentSelectedStop && currentSelectedStop.cod) {
      stopOptions.set(String(currentSelectedStop.cod), { cod: String(currentSelectedStop.cod), desc: currentSelectedStop.desc || `Parada ${currentSelectedStop.cod}`, lat: currentSelectedStop.y || currentSelectedStop.lat, lng: currentSelectedStop.x || currentSelectedStop.lng });
    }
    (map && map.centerStops ? map.centerStops : []).slice(0, 8).forEach((s) => {
      if (!stopOptions.has(String(s.cod))) {
        stopOptions.set(String(s.cod), { cod: String(s.cod), desc: s.desc || s.descricao || `Parada ${s.cod}`, lat: s.y || s.lat, lng: s.x || s.lng });
      }
    });

    if (commuteCfgStop) {
      if (stopOptions.size === 0) {
        commuteCfgStop.innerHTML = `<option value="">Salve ou toque em uma parada no mapa primeiro</option>`;
      } else {
        commuteCfgStop.innerHTML = [...stopOptions.values()].map((s) => {
          const sel = cur && String(cur.stopCod) === s.cod ? "selected" : "";
          const label = `${s.desc.split("-")[0].trim()} (Cód: ${s.cod})`;
          return `<option value="${s.cod}" data-desc="${s.desc.replace(/"/g, "")}" data-lat="${s.lat || ""}" data-lng="${s.lng || ""}" ${sel}>${label}</option>`;
        }).join("");
      }
    }
    if (commuteCfgLines) {
      commuteCfgLines.value = cur && Array.isArray(cur.lines) ? cur.lines.join(", ") : "";
    }
    if (commuteConfigModal) commuteConfigModal.style.display = "flex";
  }

  async function refreshCommutePresetLive(key, traceOnMap = false) {
    const preset = getCommutePresets()[key];
    const box = document.getElementById(`commute-live-${key}`);
    if (!preset || !preset.stopCod || !box) return;

    box.innerHTML = `<div style="font-size:0.7rem;color:var(--accent-light);">🔄 Consultando chegada das linhas...</div>`;
    try {
      const fcUrl = `${SIU_BASE}/V3/buscarPrevisoes/${preset.stopCod}/false/0/POA/retornoJSON`;
      const data = await smartFetch(fcUrl, true);
      let prevs = data.previsoes || [];
      const wanted = (preset.lines || []).map((l) => normLineCode(l)).filter(Boolean);
      if (wanted.length > 0) {
        prevs = prevs.filter((p) => wanted.includes(normLineCode(p.sgLin)));
      }
      prevs.sort((a, b) => parseForecastMinutes(a.prev) - parseForecastMinutes(b.prev));

      if (traceOnMap) {
        if (preset.stopLat && preset.stopLng && map) {
          map.setView(parseFloat(preset.stopLat), parseFloat(preset.stopLng), 16);
        }
        const toTrace = prevs.length > 0
          ? [...new Set(prevs.map((p) => p.codItinerario).filter(Boolean))].slice(0, 3)
          : [];
        for (const iti of toTrace) {
          const match = prevs.find((p) => p.codItinerario === iti);
          if (!activeRoutes.has(parseInt(iti, 10))) {
            await executeToggleRoute(iti, normLineCode(match && match.sgLin), (match && match.apelidoLinha) || "", "commute", false);
          }
        }
        if (toTrace.length === 0 && wanted.length > 0) {
          for (const code of wanted.slice(0, 3)) {
            const iti = await resolveItineraryForStopLine(code, null, null, preset.stopCod);
            if (iti && !activeRoutes.has(parseInt(iti, 10))) {
              await executeToggleRoute(iti, code, "", "commute", false);
            }
          }
        }
      }

      if (prevs.length === 0) {
        let schedHint = "";
        if (wanted.length > 0) {
          const nextQro = await fetchNextScheduledDeparture(wanted[0]);
          if (nextQro) {
            schedHint = `<div style="font-size:0.7rem;color:#93c5fd;margin-top:3px;">🕒 Próxima saída tabela (${wanted[0]}): <b>${nextQro.horario}</b> (${nextQro.origem || ""})</div>`;
          }
        }
        box.innerHTML = `
          <div style="font-size:0.7rem;color:var(--text-muted);">🌙 Nenhum ônibus com GPS ativo agora.${schedHint}</div>
          <div style="display:flex;gap:6px;margin-top:4px;">
            <button class="btn-small commute-act-alarm" style="flex:1;background:rgba(245,158,11,0.16);border-color:rgba(245,158,11,0.45);color:#fbbf24;">🔔 Avisar quando sair</button>
            ${wanted[0] ? `<button class="btn-small commute-act-sched" style="background:rgba(59,130,246,0.2);color:#93c5fd;">🕒 Horários</button>` : ""}
          </div>
        `;
      } else {
        const rowsHtml = prevs.slice(0, 4).map((p, idx) => {
          const code = normLineCode(p.sgLin);
          const mins = parseForecastMinutes(p.prev);
          const etaClock = (mins < 9999 && !String(p.prev || "").toUpperCase().includes("SAÍDA"))
            ? ` (~${new Date(Date.now() + mins * 60000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`
            : "";
          return `
            <div class="commute-eta-row ${idx === 0 ? "first" : ""}">
              <div>
                <b style="color:#fff;">${idx === 0 ? "🥇 " : ""}${code}</b>
                <span style="color:#cbd5e1;font-size:0.7rem;"> • ${p.prev}${etaClock}</span>
              </div>
              ${getVehicleSignalBadgeHtml(p.numVeicGestor || "", p.prev)}
            </div>
          `;
        }).join("");

        box.innerHTML = `
          ${rowsHtml}
          <div style="display:flex;gap:6px;margin-top:4px;">
            <button class="btn-small commute-act-trace" style="flex:1;background:#2563eb;color:#fff;font-weight:700;">🛣️ Ver no Mapa</button>
            <button class="btn-small commute-act-alarm" style="flex:1;background:rgba(245,158,11,0.18);border-color:#f59e0b;color:#fbbf24;font-weight:700;">🔔 Avisar Próximo</button>
          </div>
        `;
      }

      const traceBtn = box.querySelector(".commute-act-trace");
      if (traceBtn) {
        traceBtn.onclick = (e) => {
          e.stopPropagation();
          refreshCommutePresetLive(key, true);
          collapsePanel();
        };
      }
      const alarmBtn = box.querySelector(".commute-act-alarm");
      if (alarmBtn) {
        alarmBtn.onclick = (e) => {
          e.stopPropagation();
          startBoardingAlarm(preset.stopCod, preset.stopDesc, preset.lines || [], getAlarmThresholdMins(), preset.stopLat, preset.stopLng);
        };
      }
      const schedBtn = box.querySelector(".commute-act-sched");
      if (schedBtn && wanted[0]) {
        schedBtn.onclick = (e) => {
          e.stopPropagation();
          openLineScheduleModal(wanted[0], "");
        };
      }
    } catch (e) {
      box.innerHTML = `<div style="font-size:0.7rem;color:#f87171;">Toque para atualizar chegadas.</div>`;
    }
  }

  function renderCommutePresets() {
    const presets = getCommutePresets();
    ["home", "work"].forEach((key) => {
      const p = presets[key];
      const meta = document.getElementById(`commute-meta-${key}`);
      const liveBox = document.getElementById(`commute-live-${key}`);
      if (!meta || !liveBox) return;
      if (!p || !p.stopCod) {
        meta.textContent = key === "home"
          ? "Toque em ⚙️ para definir parada e linhas (ex: 5103, 5106)"
          : "Toque em ⚙️ para definir parada e linhas";
        liveBox.innerHTML = "";
      } else {
        const lineStr = (p.lines && p.lines.length > 0) ? `Linhas: ${p.lines.join(", ")}` : "Todas as linhas";
        meta.textContent = `🚏 ${(p.stopDesc || "Parada " + p.stopCod).split("-")[0].trim()} • ${lineStr}`;
        refreshCommutePresetLive(key, false);
      }
    });
  }

  document.querySelectorAll(".commute-cfg-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openCommuteConfig(btn.dataset.commute);
    });
  });

  ["home", "work"].forEach((key) => {
    const card = document.getElementById(`commute-card-${key}`);
    if (card) {
      card.addEventListener("click", () => {
        const p = getCommutePresets()[key];
        if (!p || !p.stopCod) {
          openCommuteConfig(key);
        } else {
          refreshCommutePresetLive(key, true);
        }
      });
    }
  });

  if (btnCloseCommuteCfg && commuteConfigModal) {
    btnCloseCommuteCfg.addEventListener("click", () => {
      commuteConfigModal.style.display = "none";
    });
  }
  if (btnSaveCommuteCfg) {
    btnSaveCommuteCfg.addEventListener("click", () => {
      if (!commuteCfgStop || !commuteCfgStop.value) {
        showToast("Salve ou selecione uma parada no mapa primeiro.");
        return;
      }
      const opt = commuteCfgStop.options[commuteCfgStop.selectedIndex];
      const lines = (commuteCfgLines ? commuteCfgLines.value : "")
        .split(/[,;\s]+/)
        .map((s) => normLineCode(s))
        .filter(Boolean);
      const presets = getCommutePresets();
      presets[editingCommuteKey] = {
        stopCod: commuteCfgStop.value,
        stopDesc: opt ? (opt.dataset.desc || opt.textContent) : `Parada ${commuteCfgStop.value}`,
        stopLat: opt ? opt.dataset.lat : "",
        stopLng: opt ? opt.dataset.lng : "",
        lines
      };
      saveCommutePresets(presets);
      if (commuteConfigModal) commuteConfigModal.style.display = "none";
      renderCommutePresets();
      showToast("✅ Trajeto rápido salvo!");
    });
  }
  if (btnClearCommuteCfg) {
    btnClearCommuteCfg.addEventListener("click", () => {
      const presets = getCommutePresets();
      presets[editingCommuteKey] = null;
      saveCommutePresets(presets);
      if (commuteConfigModal) commuteConfigModal.style.display = "none";
      renderCommutePresets();
      showToast("Trajeto limpo.");
    });
  }

  if (btnAbout && aboutModal) {
    btnAbout.addEventListener("click", openAboutModal);
  }

  if (btnCloseAbout && aboutModal) {
    btnCloseAbout.addEventListener("click", () => {
      aboutModal.style.display = "none";
    });
  }

  if (btnModalOk && aboutModal) {
    btnModalOk.addEventListener("click", () => {
      aboutModal.style.display = "none";
    });
  }

  if (aboutBtnSetHome) {
    aboutBtnSetHome.addEventListener("click", () => {
      if (aboutModal) aboutModal.style.display = "none";
      openLocationPicker("home");
    });
  }

  if (aboutBtnOpenDev) {
    aboutBtnOpenDev.addEventListener("click", () => {
      if (aboutModal) aboutModal.style.display = "none";
      setDevMode(!isDevModeActive);
    });
  }

  if (btnCloseLog && debugLogDrawer) {
    btnCloseLog.addEventListener("click", () => {
      debugLogDrawer.classList.remove("open");
    });
  }

  if (btnClearLog) {
    btnClearLog.addEventListener("click", () => {
      window.appLogs = [];
      const el = document.getElementById("debug-log-content");
      if (el) el.innerHTML = "";
      const badge = document.getElementById("log-count-badge");
      if (badge) badge.textContent = "0";
    });
  }

  // --- BOTÃO IR: Traçar Melhores Rotas sob demanda do usuário ---
  const btnCalcTrip = document.getElementById("btn-calc-trip");
  if (btnCalcTrip) {
    btnCalcTrip.addEventListener("click", () => {
      tripMatchesCalculated = true;
      btnCalcTrip.classList.remove("needs-calc");
      fetchTripMatches();
      expandPanel();
    });
  }

  // --- BOTÃO VOLTAR PARA FROTA / LINHAS NA ABA ÔNIBUS ---
  const btnBackToFleet = document.getElementById("btn-back-to-fleet");
  if (btnBackToFleet) {
    btnBackToFleet.addEventListener("click", () => {
      currentSelectedBus = null;
      if (map) map.setSelection(null, null);
      const bdc = document.getElementById("bus-details-content");
      if (bdc) bdc.style.display = "none";
      const bde = document.getElementById("bus-details-empty");
      if (bde && activeRoutes.size === 0) bde.style.display = "block";
      const trackedSec = document.getElementById("tracked-lines-section");
      if (trackedSec) trackedSec.scrollIntoView({ behavior: "smooth" });
    });
  }

  // Auto-refresh moving buses every 10 seconds (Apenas coordenadas de ônibus, sem piscar e sem recalcular rotas pesadas)
  setInterval(() => {
    if (map) {
      const center = map.getCenter();
      fetchBusesAround(center.lat, center.lng);
    }
    // Atualiza frota em tempo real de todas as rotas ativas
    for (const iti of activeRoutes.keys()) {
      fetchBusesForIti(iti);
    }
    // Verifica alarmes ativos de embarque/desembarque
    checkActiveTripAlarm();
  }, 10000);

  // Initialize immediately or on DOM ready
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initMap);
  } else {
    initMap();
  }
})();
