/**
 * bird-setup-wizard.js — first-run setup wizard modal
 *
 * Loads after bird-vue-core.js. Exposes:
 *   BIRDASH.SetupWizard      — Vue component
 *   BIRDASH.openSetupWizard()— manual trigger (called by Settings button)
 *   BIRDASH.checkSetupStatus()— returns Promise<{needed, …}> from /api/setup/status
 *
 * Phase 1 surface: Welcome → Location → Recap. P2 adds Audio + Model,
 * P3 adds Filters + Integrations + first-launch auto-trigger.
 *
 * The wizard state lives in a single reactive object exposed on BIRDASH
 * so any page that includes `<setup-wizard>` shares the same instance —
 * makes the "redo wizard" button work from any page.
 */
(function (Vue, BIRDASH) {
  'use strict';
  const { reactive, ref, computed, onMounted, onUnmounted } = Vue;
  const { useI18n } = BIRDASH;

  // ── Global wizard state (single instance shared across pages) ──────────
  const state = reactive({
    open: false,
    step: 0,
    hardware: null,
    loading: false,
    applying: false,
    results: null,
    errors: [],
    engineStatus: null,   // null | 'starting' | 'started' | 'partial' | 'failed'
    engineMessage: '',
    // Accumulated user choices — defaults populated when we open the
    // wizard (so reopening starts fresh from current config).
    choices: {
      location:     { latitude: null, longitude: null },
      audio:        { device_id: '', device_name: '' },
      model:        { primary: '', secondary: null, dual: false },
      filters:      { privacy: true, dog: false },
      integrations: { birdweather_station_id: '', apprise_urls: [] },
    },
  });

  // Steps order. P3 will splice 'filters' and 'integrations' between
  // 'model' and 'recap'. Each step has: key (for i18n), required (cannot skip).
  const STEPS = [
    { key: 'welcome',      required: false },
    { key: 'location',     required: true  },
    { key: 'audio',        required: true  },
    { key: 'model',        required: true  },
    { key: 'filters',      required: false },
    { key: 'integrations', required: false },
    { key: 'recap',        required: false },
  ];

  // Available models cache — populated lazily on first wizard open.
  // Used by the "advanced model picker" toggle on the model step.
  const availableModels = ref([]);
  async function loadAvailableModels() {
    if (availableModels.value.length) return;
    try {
      const r = await fetch('/birds/api/models');
      if (r.ok) {
        const data = await r.json();
        availableModels.value = data.models || [];
      }
    } catch {}
  }

  // ── API helpers ────────────────────────────────────────────────────────
  async function checkSetupStatus() {
    try {
      const r = await fetch('/birds/api/setup/status');
      if (!r.ok) return { needed: false };
      return await r.json();
    } catch { return { needed: false }; }
  }

  async function loadHardware() {
    state.loading = true;
    try {
      const r = await fetch('/birds/api/setup/hardware-profile');
      if (r.ok) {
        state.hardware = await r.json();
        // Seed audio + model defaults from hardware recommendations,
        // but only if the user hasn't already changed those fields
        // (preloadCurrentConfig may have set them from current config).
        const hw = state.hardware;
        // The station records from "birdash": show the card behind it.
        const used = hw?.audio?.devices?.find(d => d.current);
        if (used) {
          state.choices.audio.device_id = used.cardId;
          state.choices.audio.device_name = used.desc || used.name;
        }
        if (hw?.audio?.devices?.length && !state.choices.audio.device_id) {
          const idx = hw.audio.recommended >= 0 ? hw.audio.recommended : 0;
          const dev = hw.audio.devices[idx];
          state.choices.audio.device_id = dev.cardId;
          state.choices.audio.device_name = dev.desc || dev.name;
        }
        if (hw?.recommendations?.models && !state.choices.model.primary) {
          const rec = hw.recommendations.models;
          state.choices.model.primary = rec.primary;
          state.choices.model.secondary = rec.secondary;
          state.choices.model.dual = rec.dual;
        }
      }
    } catch { state.hardware = null; }
    state.loading = false;
  }

  // Pre-populate from current BirdNET config so re-runs show current
  // values instead of empty fields. Hardware-detected defaults only kick
  // in if these are empty (e.g. fresh install).
  async function preloadCurrentConfig() {
    try {
      const r = await fetch('/birds/api/settings');
      if (!r.ok) return;
      const conf = await r.json();
      const lat = parseFloat(conf.LATITUDE || conf.latitude || '0');
      const lon = parseFloat(conf.LONGITUDE || conf.longitude || '0');
      if (!isNaN(lat) && !isNaN(lon) && (lat !== 0 || lon !== 0)) {
        state.choices.location.latitude = lat;
        state.choices.location.longitude = lon;
      }
      if (conf.MODEL || conf.model) {
        state.choices.model.primary = conf.MODEL || conf.model;
        state.choices.model.dual = String(conf.DUAL_MODEL_ENABLED || '0') === '1';
        state.choices.model.secondary = conf.SECONDARY_MODEL || null;
      }
      // Pre-filters and BirdWeather are also in birdnet.conf
      if ('PRIVACY_FILTER_ENABLED' in conf) {
        state.choices.filters.privacy = String(conf.PRIVACY_FILTER_ENABLED) === '1';
      }
      if ('DOG_FILTER_ENABLED' in conf) {
        state.choices.filters.dog = String(conf.DOG_FILTER_ENABLED) === '1';
      }
      if (conf.BIRDWEATHER_ID) {
        state.choices.integrations.birdweather_station_id = conf.BIRDWEATHER_ID;
      }
    } catch {}
    // Load current audio device too
    try {
      const r = await fetch('/birds/api/audio/config');
      if (r.ok) {
        const cfg = await r.json();
        if (cfg.device_id) {
          state.choices.audio.device_id = cfg.device_id;
          state.choices.audio.device_name = cfg.device_name || '';
        }
      }
    } catch {}
    // Load current Apprise URLs
    try {
      const r = await fetch('/birds/api/apprise');
      if (r.ok) {
        const data = await r.json();
        if (data.urls) {
          state.choices.integrations.apprise_urls = data.urls.split('\n').map(s => s.trim()).filter(Boolean);
        }
      }
    } catch {}
  }

  async function applyChoices() {
    state.applying = true;
    state.results = null;
    state.errors = [];
    try {
      const r = await fetch('/birds/api/setup/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.choices),
      });
      const data = await r.json();
      if (!r.ok || !data.ok) {
        state.errors.push(data.message || data.error || 'apply_failed');
      } else {
        state.results = data.results;
      }
    } catch (e) {
      state.errors.push(e.message || 'network_error');
    }
    state.applying = false;
  }

  // Start both engine services after the wizard has written config.
  // On a fresh install the units exist but were never started (or were
  // running with empty config and idle). We hit /api/services/restart
  // for each — `restart` works whether the unit is active or inactive.
  // engineStatus values: null (idle) | 'starting' | 'started' | 'partial' | 'failed'
  async function startEngine() {
    state.engineStatus = 'starting';
    state.engineMessage = '';
    const targets = ['birdengine', 'birdengine-recording'];
    const results = [];
    for (const svc of targets) {
      try {
        const r = await fetch('/birds/api/services/restart', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ service: svc }),
        });
        const d = await r.json().catch(() => ({}));
        results.push({ svc, ok: r.ok && d.ok, message: d.error || '' });
      } catch (e) {
        results.push({ svc, ok: false, message: e.message || 'network_error' });
      }
    }
    const okCount = results.filter(r => r.ok).length;
    if (okCount === targets.length) state.engineStatus = 'started';
    else if (okCount === 0)         state.engineStatus = 'failed';
    else                            state.engineStatus = 'partial';
    state.engineMessage = results.filter(r => !r.ok).map(r => `${r.svc}: ${r.message || 'failed'}`).join(' · ');
  }

  // ── Public API ─────────────────────────────────────────────────────────
  async function openSetupWizard() {
    state.step = 0;
    state.results = null;
    state.errors = [];
    state.engineStatus = null;
    state.engineMessage = '';
    state.open = true;
    // Load hardware + current config + available models in parallel;
    // wizard renders the welcome step immediately and the data lands
    // before the user reaches steps that need it.
    // Order matters: preload config first so its values aren't overwritten
    // by the hardware defaults.
    await preloadCurrentConfig();
    await Promise.all([loadHardware(), loadAvailableModels()]);
  }

  function closeWizard(force = false) {
    if (!force && state.applying) return;
    state.open = false;
    // Suppress auto-reopen for the rest of this browser session. Cleared
    // on tab close. Manual reopen via openSetupWizard() always works.
    try { sessionStorage.setItem('birdash_wizard_dismissed', '1'); } catch {}
  }

  function nextStep() {
    if (state.step < STEPS.length - 1) state.step++;
  }
  function prevStep() {
    if (state.step > 0) state.step--;
  }

  // ── Component ──────────────────────────────────────────────────────────
  const SetupWizard = {
    setup() {
      const { t } = useI18n();

      const currentStep = computed(() => STEPS[state.step] || STEPS[0]);
      const isFirst = computed(() => state.step === 0);
      const isLast = computed(() => state.step === STEPS.length - 1);
      const stepNum = computed(() => state.step + 1);
      const totalSteps = computed(() => STEPS.length);

      // Validation per step — disables Next when the step has
      // a required field that's not yet filled.
      const canAdvance = computed(() => {
        const k = currentStep.value.key;
        if (k === 'location') {
          const lat = state.choices.location.latitude;
          const lon = state.choices.location.longitude;
          return typeof lat === 'number' && typeof lon === 'number'
              && !isNaN(lat) && !isNaN(lon)
              && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
              && (lat !== 0 || lon !== 0);
        }
        if (k === 'audio') return !!state.choices.audio.device_id;
        if (k === 'model') {
          const m = state.choices.model;
          if (!m.primary) return false;
          if (m.dual && !m.secondary) return false;
          return true;
        }
        return true;
      });

      // Hardware summary used in welcome + recap steps for context.
      const hwSummary = computed(() => {
        const hw = state.hardware;
        if (!hw) return null;
        return {
          piModel: hw.pi?.model || '?',
          ram: hw.ram?.gb ? `${hw.ram.gb} GB RAM` : '',
          audio: hw.audio?.devices?.[0]?.desc || (hw.audio?.devices?.length ? hw.audio.devices[0].name : t('setup_no_audio_detected')),
          internet: hw.internet ? t('setup_online') : t('setup_offline'),
        };
      });

      // Human-friendly model label for the recap (uses BIRDASH.shortModel
      // if available, falls back to the raw identifier).
      function shortModelLabel(id) {
        if (!id) return '—';
        return (BIRDASH.shortModel && BIRDASH.shortModel(id)) || id;
      }

      // Recap building blocks — show only what the user actually configured.
      const recapItems = computed(() => {
        const items = [];
        const c = state.choices;
        if (typeof c.location.latitude === 'number') {
          items.push({
            key: 'location',
            label: t('setup_step_location'),
            value: `${c.location.latitude.toFixed(4)}, ${c.location.longitude.toFixed(4)}`,
          });
        }
        if (c.audio.device_id) {
          items.push({
            key: 'audio',
            label: t('setup_step_audio'),
            value: c.audio.device_name || c.audio.device_id,
          });
        }
        if (c.model.primary) {
          const value = c.model.dual && c.model.secondary
            ? `${shortModelLabel(c.model.primary)} + ${shortModelLabel(c.model.secondary)}`
            : shortModelLabel(c.model.primary);
          items.push({
            key: 'model',
            label: t('setup_step_model'),
            value,
          });
        }
        // Filters: only show if anything is enabled
        const fParts = [];
        if (c.filters.privacy) fParts.push(t('setup_filter_privacy_title'));
        if (c.filters.dog)     fParts.push(t('setup_filter_dog_title'));
        if (fParts.length) {
          items.push({ key: 'filters', label: t('setup_step_filters'), value: fParts.join(', ') });
        }
        // Integrations: same — only show if user filled something
        const iParts = [];
        if (c.integrations.birdweather_station_id) {
          iParts.push(`BirdWeather #${c.integrations.birdweather_station_id}`);
        }
        if (c.integrations.apprise_urls.length) {
          iParts.push(`Apprise (${c.integrations.apprise_urls.length})`);
        }
        if (iParts.length) {
          items.push({ key: 'integrations', label: t('setup_step_integrations'), value: iParts.join(', ') });
        }
        return items;
      });

      // Toggle exposing the full model picker (secondary list) — folded
      // by default to keep the simple "recommended" choice front-and-center.
      const advancedModel = ref(false);
      // What was done, by the names of the steps; the internal keys start with _.
      const shownResults = computed(() => Object.fromEntries(Object.entries(state.results || {}).filter(([k]) => !k.startsWith('_'))));

      // Apprise URLs are stored as an array internally, but the textarea
      // works on a single string. Two-way binding via a computed wouldn't
      // play nicely with v-model + onInput, so we expose a ref that mirrors
      // the array and watch the textarea's input event to sync the array.
      const appriseText = computed({
        get() { return (state.choices.integrations.apprise_urls || []).join('\n'); },
        set(v) { state.choices.integrations.apprise_urls = v.split(/\n/).map(s => s.trim()).filter(Boolean); },
      });
      // For the secondary model picker, exclude the primary from the list.
      const availableModelsForSecondary = computed(() => {
        return availableModels.value.filter(m => m !== state.choices.model.primary);
      });

      async function onApply() {
        await applyChoices();
        // If apply succeeded, jump to the final "done" view; the user
        // closes manually when they've read the results.
      }

      async function onStartEngine() {
        await startEngine();
      }

      // Escape asks the same question as the cross.
      const onKey = e => { if (e.key === 'Escape' && state.open) tryClose(); };
      onMounted(() => document.addEventListener('keydown', onKey));
      onUnmounted(() => document.removeEventListener('keydown', onKey));
      function tryClose() {
        if (state.applying) return;
        if (state.results) { closeWizard(true); return; }
        // Confirm if the user has filled anything but not applied
        const hasInput = typeof state.choices.location.latitude === 'number';
        if (hasInput && !confirm(t('setup_confirm_close'))) return;
        closeWizard();
      }

      return {
        state, t, currentStep, isFirst, isLast, stepNum, totalSteps,
        canAdvance, hwSummary, recapItems,
        availableModels, availableModelsForSecondary,
        advancedModel, shownResults, shortModelLabel, appriseText,
        nextStep, prevStep, onApply, onStartEngine, tryClose,
      };
    },
    template: `
<div v-if="state.open" class="win-back" @click.self="tryClose" data-testid="setup-wizard">
  <div class="win wiz" role="dialog" aria-modal="true" :aria-label="t('setup_title')">
    <div class="win-head">
      <div>
        <div class="card-title">{{t('setup_step_' + currentStep.key)}}</div>
        <div class="card-hint">{{t('setup_title')}} · <span class="sw-count">{{stepNum}} / {{totalSteps}}</span></div>
      </div>
      <button type="button" class="btn btn-icon btn-quiet" @click="tryClose" :title="t('close')" :aria-label="t('close')" data-testid="setup-close"><bird-icon name="x" :size="16"></bird-icon></button>
    </div>
    <div class="prog" :style="{'--p': stepNum / totalSteps}" aria-hidden="true"><i></i></div>

    <div class="win-body">
      <!-- ── Welcome ─────────────────────────────────────────── -->
      <section v-if="currentStep.key === 'welcome'">
        <p><strong>{{t('setup_welcome_title')}}</strong></p>
        <p>{{t('setup_welcome_intro')}}</p>
        <ul>
          <li>{{t('setup_welcome_will_set_location')}}</li>
          <li>{{t('setup_welcome_will_set_audio')}}</li>
          <li>{{t('setup_welcome_will_set_model')}}</li>
          <li>{{t('setup_welcome_will_set_filters')}}</li>
          <li>{{t('setup_welcome_will_set_integrations')}}</li>
        </ul>
        <div v-if="state.loading" class="sw-wait" role="status">
          <span class="spinner-inline"><i></i><i></i><i></i></span>
          {{t('setup_detecting_hardware')}}
        </div>
        <div v-else-if="hwSummary" class="sw-facts">
          <div class="tile-title">{{t('setup_detected_hardware')}}</div>
          <div><span>{{t('setup_hw_pi')}}</span><span>{{hwSummary.piModel}} · {{hwSummary.ram}}</span></div>
          <div><span>{{t('setup_hw_audio')}}</span><span>{{hwSummary.audio}}</span></div>
          <div><span>{{t('setup_hw_internet')}}</span><span>{{hwSummary.internet}}</span></div>
        </div>
      </section>

      <!-- ── Location ────────────────────────────────────────── -->
      <section v-else-if="currentStep.key === 'location'">
        <p>{{t('setup_location_desc')}}</p>
        <details>
          <summary class="link">{{t('setup_why_this_matters')}}</summary>
          <p>{{t('setup_location_why')}}</p>
        </details>
        <div class="sw-cols">
          <label class="field"><b>{{t('setup_latitude')}}</b>
            <input class="in" type="number" v-model.number="state.choices.location.latitude" step="0.0001" min="-90" max="90" placeholder="50.85">
          </label>
          <label class="field"><b>{{t('setup_longitude')}}</b>
            <input class="in" type="number" v-model.number="state.choices.location.longitude" step="0.0001" min="-180" max="180" placeholder="4.35">
          </label>
        </div>
        <div class="card-hint">{{t('setup_location_hint')}}</div>
      </section>

      <!-- ── Audio source ────────────────────────────────────── -->
      <section v-else-if="currentStep.key === 'audio'">
        <p>{{t('setup_audio_desc')}}</p>
        <details>
          <summary class="link">{{t('setup_why_this_matters')}}</summary>
          <p>{{t('setup_audio_why')}}</p>
        </details>
        <div v-if="state.loading" class="sw-wait" role="status">
          <span class="spinner-inline"><i></i><i></i><i></i></span>
          {{t('setup_detecting_hardware')}}
        </div>
        <div v-else-if="!state.hardware?.audio?.devices?.length" class="note note-warn">
          {{t('setup_no_audio_detected')}}
        </div>
        <div v-else>
          <label v-for="(d, i) in state.hardware.audio.devices" :key="d.cardId"
                 class="st-mode" :class="{'is-active': state.choices.audio.device_id === d.cardId}">
            <input type="radio" :value="d.cardId" v-model="state.choices.audio.device_id"
                   @change="state.choices.audio.device_name = d.desc || d.name">
            <span><strong>{{d.desc || d.name}}</strong>
              <span v-if="i === state.hardware.audio.recommended" class="tag tag-good">{{t('setup_recommended')}}</span>
              <span v-if="d.kind === 'usb'" class="tag">USB</span><span v-else-if="d.kind === 'builtin'" class="tag">{{t('setup_audio_builtin')}}</span>
              <small>{{d.cardId}}</small></span>
          </label>
        </div>
        <div class="card-hint">{{t('setup_audio_hint')}}</div>
      </section>

      <!-- ── Detection model ─────────────────────────────────── -->
      <section v-else-if="currentStep.key === 'model'">
        <p>{{t('setup_model_desc')}}</p>
        <details>
          <summary class="link">{{t('setup_why_this_matters')}}</summary>
          <p>{{t('setup_model_why')}}</p>
        </details>

        <!-- Recommended preset (single vs dual) -->
        <div class="sw-cols">
          <label class="st-mode" :class="{'is-active': !state.choices.model.dual}">
            <input type="radio" :checked="!state.choices.model.dual"
                   @change="state.choices.model.dual = false; state.choices.model.secondary = null">
            <span><strong>{{t('setup_model_single_title')}}</strong><small>{{t('setup_model_single_sub')}}</small></span>
          </label>
          <label class="st-mode" :class="{'is-active': state.choices.model.dual}">
            <input type="radio" :checked="state.choices.model.dual"
                   @change="state.choices.model.dual = true; if (!state.choices.model.secondary && state.hardware?.recommendations?.models?.secondary) state.choices.model.secondary = state.hardware.recommendations.models.secondary">
            <span><strong>{{t('setup_model_dual_title')}}</strong><small>{{t('setup_model_dual_sub')}}</small></span>
          </label>
        </div>

        <div class="sw-facts" v-if="state.hardware?.recommendations?.models">
          <div class="tile-title">{{t('setup_recommended_for_your_hardware')}}</div>
          <div>
            <span>{{t('setup_model_primary')}}</span>
            <span>{{shortModelLabel(state.hardware.recommendations.models.primary)}}</span>
          </div>
          <div v-if="state.hardware.recommendations.models.secondary">
            <span>{{t('setup_model_secondary')}}</span>
            <span>{{shortModelLabel(state.hardware.recommendations.models.secondary)}} ({{t('setup_model_dual')}})</span>
          </div>
        </div>

        <!-- Advanced picker -->
        <details :open="advancedModel" @toggle="advancedModel = $event.target.open">
          <summary class="link">{{t('setup_model_advanced')}}</summary>
          <div class="sw-cols">
            <label class="field"><b>{{t('setup_model_primary')}}</b>
              <select class="in" v-model="state.choices.model.primary">
                <option v-for="m in availableModels" :key="m" :value="m">{{shortModelLabel(m)}}</option>
              </select>
            </label>
            <label v-if="state.choices.model.dual" class="field"><b>{{t('setup_model_secondary')}}</b>
              <select class="in" v-model="state.choices.model.secondary">
                <option :value="null">—</option>
                <option v-for="m in availableModelsForSecondary" :key="m" :value="m">{{shortModelLabel(m)}}</option>
              </select>
            </label>
          </div>
        </details>
      </section>

      <!-- ── Pre-filters ─────────────────────────────────────── -->
      <section v-else-if="currentStep.key === 'filters'">
        <p>{{t('setup_filters_desc')}}</p>
        <details>
          <summary class="link">{{t('setup_why_this_matters')}}</summary>
          <p>{{t('setup_filters_why')}}</p>
        </details>
        <div>
          <label class="st-mode" :class="{'is-active': state.choices.filters.privacy}">
            <input type="checkbox" v-model="state.choices.filters.privacy">
            <span><strong>{{t('setup_filter_privacy_title')}}</strong><small>{{t('setup_filter_privacy_sub')}}</small></span>
          </label>
          <label class="st-mode" :class="{'is-active': state.choices.filters.dog}">
            <input type="checkbox" v-model="state.choices.filters.dog">
            <span><strong>{{t('setup_filter_dog_title')}}</strong><small>{{t('setup_filter_dog_sub')}}</small></span>
          </label>
        </div>
      </section>

      <!-- ── Integrations ────────────────────────────────────── -->
      <section v-else-if="currentStep.key === 'integrations'">
        <p>{{t('setup_integrations_desc')}}</p>
        <details>
          <summary class="link">{{t('setup_why_this_matters')}}</summary>
          <p>{{t('setup_integrations_why')}}</p>
        </details>

        <div class="sw-part">
          <div class="tile-title">
            <bird-icon name="radio" :size="14"></bird-icon>
            {{t('setup_integration_birdweather')}}
            <span class="tag">{{t('setup_optional')}}</span>
          </div>
          <p class="card-hint">{{t('setup_integration_birdweather_desc')}}</p>
          <input type="text" v-model.trim="state.choices.integrations.birdweather_station_id"
                 :placeholder="t('setup_integration_birdweather_placeholder')"
                 class="in" :aria-label="t('setup_integration_birdweather')">
        </div>

        <div class="sw-part">
          <div class="tile-title">
            <bird-icon name="bell" :size="14"></bird-icon>
            {{t('setup_integration_apprise')}}
            <span class="tag">{{t('setup_optional')}}</span>
          </div>
          <p class="card-hint">{{t('setup_integration_apprise_desc')}}</p>
          <textarea v-model="appriseText" rows="4"
                    :placeholder="t('setup_integration_apprise_placeholder')"
                    class="in mono" :aria-label="t('setup_integration_apprise')"></textarea>
        </div>

        <p class="card-hint">{{t('setup_integrations_skip_hint')}}</p>
      </section>

      <!-- ── Recap ───────────────────────────────────────────── -->
      <section v-else-if="currentStep.key === 'recap'">
        <p v-if="!state.results && !state.errors.length">{{t('setup_recap_intro')}}</p>
        <div v-if="!state.results && !state.errors.length" class="note">
          <bird-icon name="info" :size="16"></bird-icon>
          {{t('setup_recap_no_restart')}}
        </div>
        <div v-if="recapItems.length" class="sw-facts">
          <div v-for="r in recapItems" :key="r.key">
            <span>{{r.label}}</span>
            <span>{{r.value}}</span>
          </div>
        </div>
        <div v-if="state.applying" class="sw-wait" role="status">
          <span class="spinner-inline"><i></i><i></i><i></i></span>
          {{t('setup_applying')}}
        </div>
        <template v-if="state.results">
          <div class="sw-facts" data-testid="setup-results">
            <div class="tile-title">{{t('setup_done_title')}}</div>
            <div v-for="(v, k) in shownResults" :key="k">
              <span>{{t('setup_step_' + k)}}</span>
              <span class="tag" :class="v === 'ok' ? 'tag-good' : 'tag-bad'">{{v === 'ok' ? '✓' : v}}</span>
            </div>
          </div>
          <div class="note" :class="{started: 'note-good', partial: 'note-warn', failed: 'note-bad'}[state.engineStatus]" role="status">
            <template v-if="!state.engineStatus">
              <bird-icon name="play-circle" :size="18"></bird-icon>
              <div><strong>{{t('setup_engine_prompt_title')}}</strong><div>{{t('setup_engine_prompt_sub')}}</div></div>
            </template>
            <template v-else-if="state.engineStatus === 'starting'">
              <span class="spinner-inline"><i></i><i></i><i></i></span> {{t('setup_engine_starting')}}
            </template>
            <template v-else-if="state.engineStatus === 'started'">
              <bird-icon name="check-circle" :size="18"></bird-icon> {{t('setup_engine_started')}}
            </template>
            <template v-else>
              <bird-icon :name="state.engineStatus === 'partial' ? 'alert-triangle' : 'x-circle'" :size="18"></bird-icon>
              <div>{{t('setup_engine_' + state.engineStatus)}}<div v-if="state.engineMessage" class="mono">{{state.engineMessage}}</div></div>
            </template>
          </div>
        </template>
        <div v-if="state.errors.length" class="note note-bad" role="alert">
          <bird-icon name="alert-circle" :size="16"></bird-icon>
          <div><strong>{{t('setup_apply_errors')}}</strong><div v-for="(e, i) in state.errors" :key="i">{{e}}</div></div>
        </div>
      </section>
    </div>

    <div class="win-foot">
      <button v-if="!state.results" type="button" class="btn" @click="prevStep" :disabled="isFirst || state.applying">
        <bird-icon name="arrow-left" :size="14"></bird-icon> {{t('setup_back')}}
      </button>
      <!-- Pre-apply: Next / Apply -->
      <template v-if="!state.results">
        <button v-if="!isLast" type="button" class="btn btn-primary win-end" data-testid="setup-next" @click="nextStep" :disabled="!canAdvance">
          {{t('setup_next')}}
        </button>
        <button v-else type="button" class="btn btn-primary win-end" data-testid="setup-apply" @click="onApply" :disabled="state.applying">
          {{state.applying ? t('setup_applying') : t('setup_apply')}}
        </button>
      </template>
      <!-- Post-apply, engine not yet started: Later (ghost) + Start engine (primary, focused) -->
      <template v-else-if="state.engineStatus === null || state.engineStatus === 'starting'">
        <button type="button" class="btn win-end" @click="tryClose" :disabled="state.engineStatus === 'starting'">
          {{t('setup_engine_later')}}
        </button>
        <button type="button" class="btn btn-primary" @click="onStartEngine"
                :disabled="state.engineStatus === 'starting'"
                ref="engineBtn" data-testid="setup-start-engine">
          {{state.engineStatus === 'starting' ? t('setup_engine_starting') : t('setup_engine_start')}}
        </button>
      </template>
      <!-- Post-start: Close (or Retry if failed) -->
      <template v-else>
        <button v-if="state.engineStatus === 'failed' || state.engineStatus === 'partial'"
                type="button" class="btn win-end" @click="onStartEngine">
          {{t('setup_engine_retry')}}
        </button>
        <button type="button" class="btn btn-primary" :class="{'win-end': state.engineStatus === 'started'}" @click="tryClose">
          {{t('close')}}
        </button>
      </template>
    </div>
  </div>
</div>`,
  };

  // ── Register ──────────────────────────────────────────────────────────
  BIRDASH.SetupWizard = SetupWizard;
  BIRDASH.openSetupWizard = openSetupWizard;
  BIRDASH.checkSetupStatus = checkSetupStatus;
  BIRDASH._setupWizardState = state;

  // Patch registerComponents so app.use() picks up <setup-wizard>.
  const _origRegister = BIRDASH.registerComponents;
  if (_origRegister) {
    BIRDASH.registerComponents = function (app) {
      const ret = _origRegister(app);
      app.component('setup-wizard', SetupWizard);
      return ret || app;
    };
  }

  // ── Auto-launch on first run ──────────────────────────────────────────
  // Fires from every page that includes this script (the <setup-wizard>
  // tag lives in the shared shell). The previous hook was overview-only,
  // which meant fresh installs landing on today.html never saw the modal.
  // sessionStorage flag prevents re-pop after the user dismisses it.
  async function maybeAutoLaunch() {
    if (sessionStorage.getItem('birdash_wizard_dismissed')) return;
    if (state.open) return;
    try {
      const status = await checkSetupStatus();
      if (status && status.needed) openSetupWizard();
    } catch {}
  }
  function scheduleAutoLaunch() {
    // Let the page's Vue app mount first (it's set up synchronously from
    // each *.html, so a single microtask after DOMContentLoaded is enough).
    setTimeout(maybeAutoLaunch, 250);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleAutoLaunch, { once: true });
  } else {
    scheduleAutoLaunch();
  }
})(window.Vue, window.BIRDASH);
