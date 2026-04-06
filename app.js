// ─── Storage ──────────────────────────────────────────────────────────────────
// Data is persisted to the server (data/user-data.json) AND mirrored in
// localStorage for fast reads. On load we prefer server data.

const STORAGE_KEY = 'fitplan_v1';

function loadLocalData() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}

function saveLocalData(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

async function loadServerData() {
  try {
    const res = await fetch('/api/data');
    if (!res.ok) return null;
    const d = await res.json();
    return Object.keys(d).length ? d : null;
  } catch { return null; }
}

async function persistData(data) {
  saveLocalData(data);
  try {
    await fetch('/api/save-data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
  } catch { /* server might not be running — localStorage is the fallback */ }
}

// ─── State ────────────────────────────────────────────────────────────────────
let state = {
  data: null,
  activeWorkoutDay: 0,
  activeMealDay: 0
};

// ─── Default plan builder (used when no server & no saved data) ───────────────
function getDefaultData() {
  return {
    preferences: {
      age: 28, gender: 'male',
      goal: 'Build muscle (caloric surplus + progressive overload)',
      calorieTarget: 3200, proteinTarget: 200,
      equipment: 'Full gym (barbells, dumbbells, cables, machines)',
      dietaryRestrictions: [], allergies: [], notes: '', apiKey: ''
    },
    currentPlan: getDefaultPlan(),
    workoutLogs: {},
    history: []
  };
}

// ─── Init ─────────────────────────────────────────────────────────────────────
async function init() {
  // Try server first (has file-based persistence), fall back to localStorage
  let data = await loadServerData();
  if (!data) data = loadLocalData();
  if (!data) data = getDefaultData();

  state.data = data;

  // Check if Sunday auto-generation is pending
  if (data._pendingGeneration) {
    delete data._pendingGeneration;
    await persistData(data);
    if (data.preferences?.apiKey || true) {
      showToast('Sunday auto-generation triggered! Generating new plan...', 'success');
      setTimeout(() => generatePlan(true), 1500);
    }
  } else {
    checkSundayAutoGenerate();
  }

  // Default to today's workout/meal day
  const todayIndex = getTodayIndex();
  state.activeWorkoutDay = todayIndex;
  state.activeMealDay = todayIndex;

  renderAll();
  setupTabs();
}

function getTodayIndex() {
  const jsDay = new Date().getDay(); // 0=Sun, 1=Mon ... 6=Sat
  return jsDay === 0 ? 6 : jsDay - 1; // Mon=0 ... Sun=6
}

// Auto-generate if it's Sunday ≥8pm and we haven't generated this week yet
function checkSundayAutoGenerate() {
  const now = new Date();
  const isSunday = now.getDay() === 0;
  const isEvening = now.getHours() >= 20;
  if (!isSunday || !isEvening) return;

  const plan = state.data.currentPlan;
  if (!plan) return;

  const generated = new Date(plan.generatedDate || 0);
  const daysSince = (now - generated) / (1000 * 60 * 60 * 24);
  if (daysSince >= 6.5) {
    showToast("It's Sunday evening — generating your new week plan! 💪", 'success');
    setTimeout(() => generatePlan(true), 2000);
  }
}

// ─── Render All ───────────────────────────────────────────────────────────────
function renderAll() {
  renderDashboard();
  renderWorkouts();
  renderMeals();
  renderGrocery();
  renderPreferences();
}

// ─── Tabs ─────────────────────────────────────────────────────────────────────
function setupTabs() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(s => s.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
    });
  });
}

// ─── Dashboard ────────────────────────────────────────────────────────────────
function renderDashboard() {
  const plan = state.data.currentPlan;
  if (!plan) return;

  document.getElementById('week-badge').textContent = `Week ${plan.weekNumber || 1}`;

  const noteEl = document.getElementById('coach-note');
  if (plan.notes) {
    noteEl.textContent = plan.notes;
    noteEl.style.display = '';
  } else {
    noteEl.style.display = 'none';
  }

  document.getElementById('stat-calories').textContent =
    (plan.meals?.weeklyCalorieTarget || 3200).toLocaleString();
  document.getElementById('stat-protein').textContent =
    plan.meals?.weeklyProteinTarget || 200;

  const todayIndex = getTodayIndex();
  const today = plan.workout?.days?.find(d => d.dayIndex === todayIndex);
  const todayMealDay = plan.meals?.days?.[todayIndex] || plan.meals?.days?.[0];

  // Today workout
  const wEl = document.getElementById('today-workout');
  if (!today || today.isRest) {
    wEl.innerHTML = `<div style="color:var(--muted);font-size:14px;padding:12px 0;">
      😴 Rest day — recover, eat well, sleep 8 hours.
    </div>`;
  } else {
    wEl.innerHTML = `
      <div class="today-workout-name">${today.focus}</div>
      <ul class="today-exercise-list">
        ${today.exercises.map(ex => `
          <li>
            <span>${ex.name}</span>
            <span class="today-sets">${ex.targetSets} × ${ex.targetReps}</span>
          </li>`).join('')}
      </ul>`;
  }

  // Today meals
  const mEl = document.getElementById('today-meals');
  if (todayMealDay?.meals?.length) {
    mEl.innerHTML = todayMealDay.meals.map(m => `
      <div class="today-meal-item">
        <div class="today-meal-type">${m.type}</div>
        <div class="today-meal-name">${m.name}</div>
        <div class="today-meal-macros">${m.calories} kcal · ${m.protein}g protein · ${m.prepTime} min prep</div>
      </div>`).join('');
  }

  // Week overview
  const ov = document.getElementById('week-overview');
  ov.innerHTML = plan.workout.days.map(day => `
    <div class="day-chip ${day.isRest ? 'is-rest' : ''} ${day.dayIndex === todayIndex ? 'is-today' : ''}"
         onclick="goToWorkoutDay(${day.dayIndex})">
      <div class="chip-day">${day.dayName.slice(0,3)}</div>
      <div class="chip-focus">${day.isRest ? 'Rest' : (day.focus.split('—')[0] || day.focus).trim()}</div>
    </div>`).join('');
}

function goToWorkoutDay(dayIndex) {
  state.activeWorkoutDay = dayIndex;
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(s => s.classList.remove('active'));
  document.querySelector('.tab[data-tab="workouts"]').classList.add('active');
  document.getElementById('tab-workouts').classList.add('active');
  renderWorkouts();
}

// ─── Workouts ─────────────────────────────────────────────────────────────────
function renderWorkouts() {
  const plan = state.data.currentPlan;
  const logs = state.data.workoutLogs || {};
  if (!plan?.workout?.days) return;

  // Day selector
  document.getElementById('workout-day-selector').innerHTML =
    plan.workout.days.map(day => `
      <button class="day-btn ${day.isRest ? 'rest-day' : ''} ${day.dayIndex === state.activeWorkoutDay ? 'active' : ''}"
              onclick="selectWorkoutDay(${day.dayIndex})">
        ${day.dayName}${day.isRest ? ' · Rest' : ''}
      </button>`).join('');

  const day = plan.workout.days.find(d => d.dayIndex === state.activeWorkoutDay);
  const contentEl = document.getElementById('workout-content');

  if (!day || day.isRest) {
    contentEl.innerHTML = `
      <div class="card rest-day-card">
        <div class="rest-icon">🛌</div>
        <div>${day?.dayName || ''} — Rest & Recovery</div>
        <p style="color:var(--muted);font-size:14px;margin-top:10px;">
          Use this day to recover. Light walking, stretching, or yoga is fine.<br>
          Hit your calorie & protein targets. Sleep 8+ hours.
        </p>
      </div>`;
    return;
  }

  contentEl.innerHTML = `
    <div class="workout-day-header">
      <div class="workout-day-title">${day.dayName}</div>
      <div class="workout-day-focus">${day.focus}</div>
    </div>
    ${day.exercises.map((ex, ei) => {
      const key = `d${day.dayIndex}_e${ei}`;
      const savedSets = logs[key] || [];
      const rows = Array.from({ length: ex.targetSets }, (_, si) => {
        const s = savedSets[si] || {};
        return `
          <tr>
            <td><span class="set-num">Set ${si + 1}</span></td>
            <td><input type="number" id="w_${day.dayIndex}_${ei}_${si}_weight"
                       placeholder="lbs" min="0" step="2.5" value="${s.weight || ''}"
                       oninput="autoSaveSet(${day.dayIndex},${ei},${si})" /></td>
            <td><input type="number" id="w_${day.dayIndex}_${ei}_${si}_reps"
                       placeholder="reps" min="0" step="1" value="${s.reps || ''}"
                       oninput="autoSaveSet(${day.dayIndex}_${ei},${si})" /></td>
            <td>
              <button class="set-complete-btn ${s.completed ? 'done' : ''}"
                      id="w_${day.dayIndex}_${ei}_${si}_done"
                      onclick="toggleSetDone(${day.dayIndex},${ei},${si})">
                ${s.completed ? '✓ Done' : 'Mark Done'}
              </button>
            </td>
          </tr>`;
      }).join('');

      // Count completed sets for this exercise
      const completedCount = savedSets.filter(s => s?.completed).length;
      const progressBadge = completedCount > 0
        ? `<span class="exercise-tag" style="background:rgba(0,212,170,.2);color:var(--accent)">${completedCount}/${ex.targetSets} done</span>`
        : '';

      return `
        <div class="exercise-card" id="exc-${day.dayIndex}-${ei}">
          <div class="exercise-header" onclick="toggleExercise(${day.dayIndex},${ei})">
            <div style="flex:1">
              <div class="exercise-name">${ex.name}</div>
              <div class="exercise-meta">
                <span class="exercise-tag target">${ex.targetSets} × ${ex.targetReps}</span>
                <span class="exercise-tag">${ex.muscleGroup}</span>
                ${progressBadge}
              </div>
              ${ex.startingWeight ? `<div class="exercise-notes-hint">🎯 ${ex.startingWeight}</div>` : ''}
              ${ex.notes ? `<div class="exercise-notes-hint" style="margin-top:4px">${ex.notes}</div>` : ''}
            </div>
            <button class="exercise-expand-btn">Log Sets ↓</button>
          </div>
          <div class="exercise-logger" id="logger-${day.dayIndex}-${ei}">
            <table class="logger-table">
              <thead><tr>
                <th>Set</th><th>Weight (lbs)</th><th>Reps</th><th>Status</th>
              </tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>`;
    }).join('')}`;
}

function selectWorkoutDay(dayIndex) {
  state.activeWorkoutDay = dayIndex;
  renderWorkouts();
}

function toggleExercise(dayIndex, ei) {
  const logger = document.getElementById(`logger-${dayIndex}-${ei}`);
  logger.classList.toggle('open');
  const btn = document.querySelector(`#exc-${dayIndex}-${ei} .exercise-expand-btn`);
  if (btn) btn.textContent = logger.classList.contains('open') ? 'Collapse ↑' : 'Log Sets ↓';
}

function autoSaveSet(dayIndex, ei, si) {
  const weight = parseFloat(document.getElementById(`w_${dayIndex}_${ei}_${si}_weight`)?.value) || null;
  const reps = parseInt(document.getElementById(`w_${dayIndex}_${ei}_${si}_reps`)?.value) || null;
  const done = document.getElementById(`w_${dayIndex}_${ei}_${si}_done`)?.classList.contains('done') || false;
  _writeSetLog(dayIndex, ei, si, weight, reps, done);
}

function toggleSetDone(dayIndex, ei, si) {
  const btn = document.getElementById(`w_${dayIndex}_${ei}_${si}_done`);
  const isDone = !btn.classList.contains('done');
  btn.classList.toggle('done', isDone);
  btn.textContent = isDone ? '✓ Done' : 'Mark Done';
  const weight = parseFloat(document.getElementById(`w_${dayIndex}_${ei}_${si}_weight`)?.value) || null;
  const reps = parseInt(document.getElementById(`w_${dayIndex}_${ei}_${si}_reps`)?.value) || null;
  _writeSetLog(dayIndex, ei, si, weight, reps, isDone);
  if (isDone) showToast('Set logged! 💪', 'success');
}

function _writeSetLog(dayIndex, ei, si, weight, reps, completed) {
  if (!state.data.workoutLogs) state.data.workoutLogs = {};
  const key = `d${dayIndex}_e${ei}`;
  if (!state.data.workoutLogs[key]) state.data.workoutLogs[key] = [];
  state.data.workoutLogs[key][si] = { weight, reps, completed };
  persistData(state.data);
}

// ─── Meals ────────────────────────────────────────────────────────────────────
function renderMeals() {
  const plan = state.data.currentPlan;
  if (!plan?.meals?.days) return;

  document.getElementById('meal-day-selector').innerHTML =
    plan.meals.days.map((day, i) => `
      <button class="day-btn ${i === state.activeMealDay ? 'active' : ''}"
              onclick="selectMealDay(${i})">
        ${day.dayName}
      </button>`).join('');

  const day = plan.meals.days[state.activeMealDay];
  const contentEl = document.getElementById('meal-content');
  if (!day) return;

  contentEl.innerHTML = `
    <div class="meal-day-header">
      <div class="meal-day-title">${day.dayName}</div>
      <div class="meal-day-macros">~${(day.totalCalories || 0).toLocaleString()} kcal · ~${day.totalProtein || 0}g protein</div>
    </div>
    ${day.meals.map((meal, mi) => `
      <div class="meal-card">
        <div class="meal-card-header" onclick="toggleMeal(${mi})">
          <div class="meal-type-badge">${meal.type} · ⏱ ${meal.prepTime} min</div>
          <div class="meal-name">${meal.name}</div>
          <div class="meal-macros-row">
            <span class="macro-pill">🔥 <strong>${meal.calories}</strong> kcal</span>
            <span class="macro-pill">🥩 <strong>${meal.protein}g</strong> protein</span>
            <span class="macro-pill">🍞 <strong>${meal.carbs}g</strong> carbs</span>
            <span class="macro-pill">🫒 <strong>${meal.fat}g</strong> fat</span>
          </div>
        </div>
        <div class="meal-card-body" id="meal-body-${mi}">
          <div class="meal-section-title">Ingredients</div>
          <ul class="ingredients-list">
            ${meal.ingredients.map(ing => `
              <li>
                <span>${ing.item}</span>
                <span class="ingredient-amount">${ing.amount}</span>
              </li>`).join('')}
          </ul>
          <div class="meal-section-title">Instructions</div>
          <ol class="instructions-list">
            ${meal.instructions.map(step => `<li>${step}</li>`).join('')}
          </ol>
        </div>
      </div>`).join('')}`;
}

function selectMealDay(i) {
  state.activeMealDay = i;
  renderMeals();
}

function toggleMeal(mi) {
  document.getElementById(`meal-body-${mi}`).classList.toggle('open');
}

// ─── Grocery List ─────────────────────────────────────────────────────────────
function renderGrocery() {
  const plan = state.data.currentPlan;
  if (!plan?.meals?.days) return;

  const all = {};
  plan.meals.days.forEach(day => {
    (day.meals || []).forEach(meal => {
      (meal.ingredients || []).forEach(ing => {
        const cat = categorize(ing.item);
        if (!all[cat]) all[cat] = {};
        const key = ing.item.toLowerCase().trim();
        if (!all[cat][key]) all[cat][key] = { name: ing.item, amounts: [] };
        all[cat][key].amounts.push(ing.amount);
      });
    });
  });

  const catOrder = ['Proteins', 'Produce', 'Dairy & Eggs', 'Grains & Carbs', 'Canned & Jarred', 'Frozen', 'Pantry & Spices', 'Other'];
  const catIcons = {
    'Proteins': '🥩', 'Produce': '🥦', 'Dairy & Eggs': '🥛',
    'Grains & Carbs': '🍚', 'Pantry & Spices': '🧂', 'Frozen': '❄️',
    'Canned & Jarred': '🥫', 'Other': '🛒'
  };

  const sorted = catOrder.filter(c => all[c]).concat(Object.keys(all).filter(c => !catOrder.includes(c)));

  document.getElementById('grocery-content').innerHTML = sorted.map(cat => `
    <div class="grocery-category">
      <div class="grocery-category-title">${catIcons[cat] || '🛒'} ${cat}</div>
      ${Object.values(all[cat]).map((item, i) => {
        const amounts = [...new Set(item.amounts)].join(', ');
        const id = `gi-${cat.replace(/\s/g,'')}-${i}`;
        return `
          <div class="grocery-item" id="${id}" onclick="toggleGrocery('${id}')">
            <div class="grocery-check">✓</div>
            <div class="grocery-item-text">
              <div>${item.name}</div>
              <div class="grocery-item-amount">${amounts}</div>
            </div>
          </div>`;
      }).join('')}
    </div>`).join('');
}

function categorize(item) {
  const s = item.toLowerCase();
  if (/chicken|turkey|beef|steak|sirloin|salmon|tuna|shrimp|cod|fish|pork|protein powder|ground/.test(s)) return 'Proteins';
  if (/milk|yogurt|cheese|butter|cottage|cream|egg/.test(s)) return 'Dairy & Eggs';
  if (/banana|apple|berry|berries|avocado|spinach|broccoli|asparagus|tomato|lettuce|pepper|onion|garlic|carrot|celery|zucchini|mushroom|green bean|cabbage|pineapple|lime|lemon|cucumber|potato|snap pea|edamame|scallion|green onion/.test(s)) return 'Produce';
  if (/rice|oat|pasta|bread|tortilla|quinoa|noodle|flour|baguette|granola|cracker/.test(s)) return 'Grains & Carbs';
  if (/frozen/.test(s)) return 'Frozen';
  if (/canned|black bean|corn|marinara|salsa|hummus|pico|broth|sauce/.test(s)) return 'Canned & Jarred';
  if (/oil|honey|soy|mustard|seasoning|spice|salt|pepper|cumin|paprika|oregano|thyme|dill|cinnamon|vanilla|baking|vinegar|sriracha|oyster|sesame|cornstarch|chocolate|maple|almond butter|peanut butter|nut|walnut|almond|cashew|dried|raisin|cranberry|sugar/.test(s)) return 'Pantry & Spices';
  return 'Other';
}

function toggleGrocery(id) {
  document.getElementById(id).classList.toggle('checked');
}

function copyGroceryList() {
  const plan = state.data.currentPlan;
  if (!plan?.meals?.days) return;
  const all = {};
  plan.meals.days.forEach(day => {
    (day.meals || []).forEach(meal => {
      (meal.ingredients || []).forEach(ing => {
        const cat = categorize(ing.item);
        if (!all[cat]) all[cat] = {};
        const key = ing.item.toLowerCase().trim();
        if (!all[cat][key]) all[cat][key] = { name: ing.item, amounts: [] };
        all[cat][key].amounts.push(ing.amount);
      });
    });
  });
  let text = `WEEK ${plan.weekNumber || 1} GROCERY LIST\n${'='.repeat(30)}\n\n`;
  Object.entries(all).forEach(([cat, items]) => {
    text += `${cat.toUpperCase()}\n`;
    Object.values(items).forEach(item => {
      text += `  □ ${item.name} (${[...new Set(item.amounts)].join(', ')})\n`;
    });
    text += '\n';
  });
  navigator.clipboard.writeText(text).then(() => showToast('Grocery list copied!', 'success'));
}

// ─── Preferences ──────────────────────────────────────────────────────────────
function renderPreferences() {
  const p = state.data.preferences || {};
  document.getElementById('pref-age').value = p.age || 28;
  document.getElementById('pref-calories').value = p.calorieTarget || 3200;
  document.getElementById('pref-protein').value = p.proteinTarget || 200;
  document.getElementById('pref-goal').value = p.goal || '';
  document.getElementById('pref-equipment').value = p.equipment || '';
  document.getElementById('pref-restrictions').value = (p.dietaryRestrictions || []).join(', ');
  document.getElementById('pref-allergies').value = (p.allergies || []).join(', ');
  document.getElementById('pref-notes').value = p.notes || '';
  document.getElementById('pref-apikey').value = p.apiKey || '';
}

async function savePreferences(e) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const raw = Object.fromEntries(fd);
  state.data.preferences = {
    ...state.data.preferences,
    age: parseInt(raw.age),
    calorieTarget: parseInt(raw.calorieTarget),
    proteinTarget: parseInt(raw.proteinTarget),
    goal: raw.goal,
    equipment: raw.equipment,
    dietaryRestrictions: raw.dietaryRestrictions ? raw.dietaryRestrictions.split(',').map(s => s.trim()).filter(Boolean) : [],
    allergies: raw.allergies ? raw.allergies.split(',').map(s => s.trim()).filter(Boolean) : [],
    notes: raw.notes,
    apiKey: raw.apiKey
  };
  await persistData(state.data);
  document.getElementById('prefs-saved').classList.remove('hidden');
  setTimeout(() => document.getElementById('prefs-saved').classList.add('hidden'), 2500);
  showToast('Preferences saved!', 'success');
}

// ─── Generate Plan (Claude AI) ────────────────────────────────────────────────
async function generatePlan(skipConfirm = false) {
  if (!skipConfirm && !confirm('Generate a new week plan? Your current workout logs will be archived.')) return;

  const apiKey = state.data.preferences?.apiKey || '';
  document.getElementById('modal-generating').classList.remove('hidden');
  document.getElementById('btn-generate').disabled = true;

  try {
    let newPlan;
    if (apiKey) {
      newPlan = await generateWithClaude(apiKey);
    } else {
      // No API key — bump week number on default plan
      newPlan = getDefaultPlan();
      newPlan.weekNumber = (state.data.currentPlan?.weekNumber || 1) + 1;
      newPlan.generatedDate = new Date().toISOString();
      newPlan.notes = `Week ${newPlan.weekNumber} — Add your Anthropic API key in Preferences to get a personalized AI-generated plan with progressive overload!`;
    }

    // Archive
    if (!state.data.history) state.data.history = [];
    if (state.data.currentPlan) {
      state.data.history.push({
        plan: state.data.currentPlan,
        workoutLogs: state.data.workoutLogs,
        archivedAt: new Date().toISOString()
      });
      if (state.data.history.length > 12) state.data.history = state.data.history.slice(-12);
    }

    state.data.currentPlan = newPlan;
    state.data.workoutLogs = {};
    await persistData(state.data);

    renderAll();
    showToast(`Week ${newPlan.weekNumber} plan is ready! 💪`, 'success');
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
    console.error(err);
  } finally {
    document.getElementById('modal-generating').classList.add('hidden');
    document.getElementById('btn-generate').disabled = false;
  }
}

async function generateWithClaude(apiKey) {
  const data = state.data;
  const weekNum = (data.currentPlan?.weekNumber || 1) + 1;
  const prefs = data.preferences;

  // Summarize last week's logs
  const logLines = [];
  const plan = data.currentPlan;
  const logs = data.workoutLogs || {};
  if (plan?.workout?.days) {
    plan.workout.days.forEach(day => {
      if (day.isRest) return;
      day.exercises.forEach((ex, ei) => {
        const key = `d${day.dayIndex}_e${ei}`;
        const setLogs = (logs[key] || []).filter(s => s?.completed);
        if (setLogs.length) {
          const summary = setLogs.map(s => `${s.weight || '?'}lbs×${s.reps || '?'}`).join(', ');
          logLines.push(`${day.dayName} - ${ex.name} [target: ${ex.targetSets}×${ex.targetReps}]: ${summary}`);
        }
      });
    });
  }

  const prompt = `You are a professional strength coach and nutritionist. Generate a personalized Week ${weekNum} plan in JSON.

USER:
- Age: ${prefs.age}, Gender: ${prefs.gender || 'male'}
- Goal: ${prefs.goal}
- Calories: ~${prefs.calorieTarget}/day, Protein: ~${prefs.proteinTarget}g/day
- Equipment: ${prefs.equipment}
- Restrictions: ${prefs.dietaryRestrictions?.join(', ') || 'None'}
- Allergies: ${prefs.allergies?.join(', ') || 'None'}
- Notes: ${prefs.notes || 'None'}

LAST WEEK LOGS:
${logLines.length ? logLines.join('\n') : 'No sets logged — use beginner-friendly starting weights.'}

PROGRESSIVE OVERLOAD: If all target reps hit on all sets → increase compound lifts 5 lbs, isolation 2.5 lbs. If 2+ sets failed → keep same weight. Otherwise → add 1-2 reps to target.

REQUIREMENTS:
- 5 workout days (Mon/Tue/Wed/Fri/Sat). Thu/Sun = Rest.
- Push A heavy Mon, Pull A heavy Tue, Legs Wed, Push B volume Fri, Pull B+Legs Sat.
- 6-7 exercises per workout day. Include specific suggested weight for each exercise.
- 7-day meal plan, 5 meals/day (breakfast, snack, lunch, snack, dinner).
- ALL meals under 30 min prep. Clean whole ingredients. Step-by-step instructions.
- Vary meals from typical week. Hit calorie/protein targets.

Return ONLY raw JSON (no markdown fences) matching this schema exactly:
{
  "weekNumber": ${weekNum},
  "generatedDate": "${new Date().toISOString()}",
  "notes": "Coach's note for this week (1-2 sentences)",
  "workout": {
    "days": [
      {"dayIndex":0,"dayName":"Monday","focus":"Push — Chest, Shoulders & Triceps (Heavy)","isRest":false,
       "exercises":[{"name":"","targetSets":4,"targetReps":"6-8","startingWeight":"185 lbs","notes":"","muscleGroup":""}]}
    ]
  },
  "meals": {
    "weeklyCalorieTarget": ${prefs.calorieTarget},
    "weeklyProteinTarget": ${prefs.proteinTarget},
    "days": [
      {"dayName":"Monday","totalCalories":${prefs.calorieTarget},"totalProtein":${prefs.proteinTarget},
       "meals":[{"type":"breakfast","name":"","prepTime":10,"calories":650,"protein":45,"carbs":80,"fat":15,
                 "ingredients":[{"item":"","amount":""}],"instructions":[""]}]}
    ]
  }
}`;

  const payload = {
    model: 'claude-opus-4-6',
    max_tokens: 16000,
    messages: [{ role: 'user', content: prompt }]
  };

  // Try server proxy first (avoids CORS), then direct API call
  let responseText;
  try {
    const res = await fetch('/api/claude', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey, payload })
    });
    if (res.ok) {
      const data = await res.json();
      responseText = data.content?.[0]?.text;
    }
  } catch { /* server not running, try direct */ }

  if (!responseText) {
    // Direct browser → Claude API (works if server not running)
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error?.message || `API error ${res.status}`);
    }
    const data = await res.json();
    responseText = data.content?.[0]?.text;
  }

  if (!responseText) throw new Error('No response from Claude');

  // Extract JSON
  const match = responseText.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('Claude did not return valid JSON');
  return JSON.parse(match[0]);
}

// ─── Toast ────────────────────────────────────────────────────────────────────
let _toastTimer;
function showToast(msg, type = 'success') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
}

// ─── Default Plan Data ────────────────────────────────────────────────────────
function getDefaultPlan() {
  return {
    weekNumber: 1,
    generatedDate: new Date().toISOString(),
    notes: "Week 1 — Establishing your baseline. Focus on perfect form. Log every set so next week's plan can be personalized.",
    workout: {
      days: [
        { dayIndex:0, dayName:"Monday", focus:"Push — Chest, Shoulders & Triceps (Heavy)", isRest:false,
          exercises:[
            {name:"Barbell Bench Press",targetSets:4,targetReps:"6-8",startingWeight:"Start with a weight you can do 8 solid reps — add weight until last 2 reps are hard",notes:"Retract scapula, feet flat, 2s controlled descent.",muscleGroup:"Chest"},
            {name:"Incline Dumbbell Press",targetSets:3,targetReps:"10-12",startingWeight:"~60-70% of flat press weight",notes:"30° incline. Full stretch at bottom.",muscleGroup:"Upper Chest"},
            {name:"Overhead Barbell Press",targetSets:3,targetReps:"8-10",startingWeight:"Light-Moderate — form first",notes:"Standing or seated. Brace core hard.",muscleGroup:"Shoulders"},
            {name:"Cable Lateral Raises",targetSets:3,targetReps:"12-15",startingWeight:"Light — squeeze the delt",notes:"Slight elbow bend. Lead with elbow, not wrist.",muscleGroup:"Side Delts"},
            {name:"Tricep Rope Pushdown",targetSets:3,targetReps:"12-15",startingWeight:"Moderate",notes:"Elbows pinned to sides. Spread rope at bottom.",muscleGroup:"Triceps"},
            {name:"Overhead Dumbbell Tricep Extension",targetSets:3,targetReps:"12-15",startingWeight:"Moderate",notes:"Keep elbows close to head. Full ROM.",muscleGroup:"Triceps"}
          ]
        },
        { dayIndex:1, dayName:"Tuesday", focus:"Pull — Back & Biceps (Heavy)", isRest:false,
          exercises:[
            {name:"Conventional Deadlift",targetSets:4,targetReps:"5-6",startingWeight:"Heavy — RPE 8-9. Pick a weight that's tough but form stays perfect.",notes:"Hinge at hips. Bar close to shins. Engage lats before pulling.",muscleGroup:"Back / Posterior Chain"},
            {name:"Weighted Pull-ups",targetSets:4,targetReps:"6-8",startingWeight:"Bodyweight or +10-25 lbs",notes:"Dead hang start. Pull elbows to hips.",muscleGroup:"Lats"},
            {name:"Barbell Bent-Over Row",targetSets:3,targetReps:"8-10",startingWeight:"Moderate-Heavy",notes:"Hinge 45°. Pull bar to lower chest. Control descent.",muscleGroup:"Mid Back"},
            {name:"Seated Cable Row",targetSets:3,targetReps:"10-12",startingWeight:"Moderate",notes:"Chest up. Squeeze shoulder blades together at top.",muscleGroup:"Mid / Lower Back"},
            {name:"Barbell Bicep Curl",targetSets:3,targetReps:"10-12",startingWeight:"Moderate",notes:"No swinging. Full extension at bottom.",muscleGroup:"Biceps"},
            {name:"Hammer Curl",targetSets:3,targetReps:"12-15",startingWeight:"Moderate",notes:"Neutral grip. Alternating or simultaneous.",muscleGroup:"Biceps / Brachialis"}
          ]
        },
        { dayIndex:2, dayName:"Wednesday", focus:"Legs — Quad Focus + Core", isRest:false,
          exercises:[
            {name:"Barbell Back Squat",targetSets:4,targetReps:"6-8",startingWeight:"Heavy — RPE 8. Hip crease below parallel.",notes:"Drive knees out. Brace hard. Controlled descent.",muscleGroup:"Quads / Glutes"},
            {name:"Leg Press",targetSets:3,targetReps:"10-12",startingWeight:"Moderate-Heavy",notes:"Feet shoulder-width. Don't lock out knees at top.",muscleGroup:"Quads / Glutes"},
            {name:"Romanian Deadlift",targetSets:3,targetReps:"10-12",startingWeight:"Moderate",notes:"Soft knee bend. Push hips back. Feel hamstring stretch.",muscleGroup:"Hamstrings / Glutes"},
            {name:"Seated Leg Curl",targetSets:3,targetReps:"12-15",startingWeight:"Moderate",notes:"Full ROM. Pause at peak contraction.",muscleGroup:"Hamstrings"},
            {name:"Leg Extension",targetSets:3,targetReps:"12-15",startingWeight:"Moderate",notes:"Squeeze quad hard at top.",muscleGroup:"Quads"},
            {name:"Standing Calf Raise",targetSets:4,targetReps:"15-20",startingWeight:"Bodyweight or loaded",notes:"Full stretch at bottom, 1s pause at top.",muscleGroup:"Calves"},
            {name:"Plank",targetSets:3,targetReps:"45-60 sec",startingWeight:"Bodyweight",notes:"Squeeze glutes & abs. Don't let hips sag.",muscleGroup:"Core"}
          ]
        },
        { dayIndex:3, dayName:"Thursday", focus:"Rest & Recovery", isRest:true, exercises:[] },
        { dayIndex:4, dayName:"Friday", focus:"Push — Volume Day (Shoulders & Chest)", isRest:false,
          exercises:[
            {name:"Incline Barbell Press",targetSets:4,targetReps:"10-12",startingWeight:"~70-75% of Monday's bench weight",notes:"More reps, lighter than Monday. Pump the chest.",muscleGroup:"Upper Chest"},
            {name:"Dumbbell Bench Press",targetSets:3,targetReps:"12-15",startingWeight:"Moderate",notes:"Full ROM. Feel the stretch.",muscleGroup:"Chest"},
            {name:"Cable Chest Flyes",targetSets:3,targetReps:"12-15",startingWeight:"Light-Moderate",notes:"Slight elbow bend. Squeeze chest at center.",muscleGroup:"Chest"},
            {name:"Dumbbell Shoulder Press",targetSets:3,targetReps:"10-12",startingWeight:"Moderate",notes:"Don't lock elbows at top.",muscleGroup:"Shoulders"},
            {name:"Arnold Press",targetSets:3,targetReps:"12-15",startingWeight:"Light-Moderate",notes:"Rotate through the full movement. Slow and controlled.",muscleGroup:"Shoulders"},
            {name:"Tricep Dips",targetSets:3,targetReps:"10-15",startingWeight:"Bodyweight",notes:"Lean slightly forward. Elbows back, not flared.",muscleGroup:"Triceps"}
          ]
        },
        { dayIndex:5, dayName:"Saturday", focus:"Pull Volume + Legs (Lighter)", isRest:false,
          exercises:[
            {name:"Lat Pulldown",targetSets:4,targetReps:"10-12",startingWeight:"Moderate",notes:"Pull bar to upper chest. Squeeze lats.",muscleGroup:"Lats"},
            {name:"T-Bar Row",targetSets:3,targetReps:"10-12",startingWeight:"Moderate",notes:"Chest on pad. Pull elbows back and up.",muscleGroup:"Mid Back"},
            {name:"Face Pulls",targetSets:3,targetReps:"15-20",startingWeight:"Light",notes:"Pull to forehead level. External rotation at end.",muscleGroup:"Rear Delts"},
            {name:"Incline Dumbbell Curl",targetSets:3,targetReps:"12-15",startingWeight:"Light-Moderate",notes:"Arms hang straight. Long stretch. Full contraction.",muscleGroup:"Biceps"},
            {name:"Goblet Squat",targetSets:3,targetReps:"15",startingWeight:"Moderate dumbbell",notes:"Hold at chest. Upright torso. Deep squat.",muscleGroup:"Quads / Glutes"},
            {name:"Walking Lunges",targetSets:3,targetReps:"20 steps (10 each)",startingWeight:"Bodyweight or light dumbbells",notes:"Long stride. Back knee nearly touches floor.",muscleGroup:"Quads / Glutes / Hamstrings"},
            {name:"Seated Calf Raise",targetSets:3,targetReps:"20",startingWeight:"Moderate",notes:"Full ROM. 1s pause at top.",muscleGroup:"Calves"}
          ]
        },
        { dayIndex:6, dayName:"Sunday", focus:"Rest & Recovery", isRest:true, exercises:[] }
      ]
    },
    meals: {
      weeklyCalorieTarget: 3200,
      weeklyProteinTarget: 200,
      days: [
        { dayName:"Monday", totalCalories:3180, totalProtein:202,
          meals:[
            {type:"breakfast",name:"Power Protein Oats",prepTime:10,calories:640,protein:45,carbs:82,fat:14,
             ingredients:[{item:"Rolled oats",amount:"1 cup (90g)"},{item:"Vanilla protein powder",amount:"1 scoop (30g)"},{item:"Whole milk",amount:"1 cup (240ml)"},{item:"Banana",amount:"1 large"},{item:"Peanut butter",amount:"1 tbsp"},{item:"Honey",amount:"1 tsp"},{item:"Cinnamon",amount:"½ tsp"}],
             instructions:["Pour milk into a saucepan over medium heat.","Add oats and cinnamon. Stir to combine.","Cook 5-6 minutes, stirring frequently, until oats are thick and creamy.","Remove from heat. Let sit 1 minute, then stir in protein powder until smooth.","Transfer to bowl. Top with sliced banana, peanut butter, and honey."]},
            {type:"snack",name:"Greek Yogurt Parfait",prepTime:3,calories:320,protein:28,carbs:36,fat:6,
             ingredients:[{item:"Plain Greek yogurt (2%)",amount:"1 cup (227g)"},{item:"Mixed berries",amount:"½ cup"},{item:"Granola (low sugar)",amount:"¼ cup"},{item:"Honey",amount:"1 tsp"}],
             instructions:["Spoon Greek yogurt into a bowl.","Layer berries on top.","Sprinkle granola over berries.","Drizzle honey. Serve immediately."]},
            {type:"lunch",name:"Ground Turkey Rice Bowl",prepTime:20,calories:780,protein:58,carbs:88,fat:18,
             ingredients:[{item:"Lean ground turkey (93%)",amount:"6 oz (170g)"},{item:"Cooked white or brown rice",amount:"1½ cups"},{item:"Bell pepper",amount:"½ cup, diced"},{item:"Garlic",amount:"2 cloves, minced"},{item:"Olive oil",amount:"1 tbsp"},{item:"Soy sauce (low sodium)",amount:"1 tbsp"},{item:"Sriracha",amount:"1 tsp (optional)"},{item:"Green onion",amount:"2 stalks, sliced"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Cook rice per package directions (or use pre-cooked).","Heat olive oil in skillet over medium-high. Add garlic and pepper. Sauté 2 min.","Add turkey. Break apart. Cook 7-8 min until browned.","Add soy sauce and sriracha. Stir. Cook 1 more minute.","Serve turkey over rice. Garnish with green onion."]},
            {type:"snack",name:"Rice Cakes with Almond Butter & Banana",prepTime:2,calories:290,protein:8,carbs:42,fat:11,
             ingredients:[{item:"Rice cakes (plain)",amount:"2"},{item:"Almond butter",amount:"1½ tbsp"},{item:"Banana",amount:"½"}],
             instructions:["Spread almond butter evenly on each rice cake.","Slice banana and layer on top. Eat immediately."]},
            {type:"dinner",name:"Garlic Herb Chicken with Sweet Potato & Broccoli",prepTime:28,calories:850,protein:63,carbs:72,fat:22,
             ingredients:[{item:"Chicken breast",amount:"8 oz (225g)"},{item:"Sweet potato",amount:"1 large (300g)"},{item:"Broccoli florets",amount:"2 cups"},{item:"Olive oil",amount:"2 tbsp"},{item:"Garlic powder",amount:"1 tsp"},{item:"Paprika",amount:"1 tsp"},{item:"Dried oregano",amount:"½ tsp"},{item:"Salt & pepper",amount:"to taste"},{item:"Lemon",amount:"½"}],
             instructions:["Preheat oven to 425°F. Line a sheet pan with foil.","Pierce sweet potato with fork. Microwave 8-10 min, flipping halfway. Set aside.","Pat chicken dry. Rub with 1 tbsp oil, garlic powder, paprika, oregano, salt, pepper.","Sear chicken in oven-safe skillet over medium-high 3 min/side until golden.","Transfer to oven. Bake 12-15 min until internal temp is 165°F.","Toss broccoli with remaining oil, salt, pepper. Spread on sheet pan. Roast 12-15 min.","Rest chicken 3 min. Slice. Squeeze lemon over everything. Plate and serve."]}
          ]
        },
        { dayName:"Tuesday", totalCalories:3210, totalProtein:204,
          meals:[
            {type:"breakfast",name:"Scrambled Eggs & Avocado Toast",prepTime:10,calories:660,protein:38,carbs:52,fat:32,
             ingredients:[{item:"Eggs",amount:"4 large"},{item:"Whole grain bread",amount:"2 slices"},{item:"Avocado",amount:"½"},{item:"Whole milk",amount:"2 tbsp"},{item:"Butter",amount:"1 tsp"},{item:"Salt, pepper, red pepper flakes",amount:"to taste"}],
             instructions:["Toast bread until golden.","Crack eggs into bowl. Add milk, salt, pepper. Whisk.","Melt butter in non-stick skillet over medium-low.","Pour eggs in. Fold gently with spatula every 30s. Remove while slightly underdone.","Mash avocado on toast. Season with salt and red pepper flakes.","Serve eggs alongside toast."]},
            {type:"snack",name:"Cottage Cheese with Pineapple",prepTime:2,calories:310,protein:30,carbs:30,fat:6,
             ingredients:[{item:"Cottage cheese (2% fat)",amount:"1 cup (226g)"},{item:"Pineapple chunks",amount:"½ cup"},{item:"Honey",amount:"1 tsp (optional)"}],
             instructions:["Scoop cottage cheese into bowl.","Top with pineapple and optional honey. Eat immediately."]},
            {type:"lunch",name:"Tuna Salad Stuffed Wrap",prepTime:10,calories:750,protein:60,carbs:62,fat:22,
             ingredients:[{item:"Canned tuna in water",amount:"2 cans (5 oz each), drained"},{item:"Whole wheat tortilla (large)",amount:"1"},{item:"Greek yogurt (plain)",amount:"2 tbsp"},{item:"Dijon mustard",amount:"1 tsp"},{item:"Celery",amount:"1 stalk, diced"},{item:"Red onion",amount:"2 tbsp, diced"},{item:"Romaine lettuce",amount:"2 leaves"},{item:"Tomato",amount:"½, sliced"},{item:"Lemon juice",amount:"1 tsp"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Drain tuna and place in bowl.","Add Greek yogurt, mustard, celery, red onion, lemon juice. Mix. Season.","Warm tortilla in dry pan 30s per side.","Layer lettuce and tomato on tortilla. Add tuna mixture.","Roll tightly — fold sides in, then roll from bottom. Slice in half."]},
            {type:"snack",name:"Almonds & Banana",prepTime:1,calories:290,protein:8,carbs:32,fat:16,
             ingredients:[{item:"Raw almonds",amount:"1 oz (28g, ~23 almonds)"},{item:"Banana",amount:"1 medium"}],
             instructions:["Eat together."]},
            {type:"dinner",name:"Beef & Vegetable Stir Fry with Rice",prepTime:22,calories:860,protein:58,carbs:78,fat:28,
             ingredients:[{item:"Lean beef sirloin, thinly sliced",amount:"7 oz (200g)"},{item:"Cooked white rice",amount:"1½ cups"},{item:"Broccoli florets",amount:"1 cup"},{item:"Snap peas",amount:"½ cup"},{item:"Carrots, julienned",amount:"½ cup"},{item:"Garlic",amount:"3 cloves, minced"},{item:"Fresh ginger",amount:"1 tsp, grated"},{item:"Soy sauce (low sodium)",amount:"2 tbsp"},{item:"Oyster sauce",amount:"1 tbsp"},{item:"Sesame oil",amount:"1 tsp"},{item:"Vegetable oil",amount:"2 tbsp"},{item:"Cornstarch",amount:"1 tsp"}],
             instructions:["Toss beef with cornstarch and 1 tbsp soy sauce. Sit 5 min.","Mix remaining soy sauce, oyster sauce, sesame oil. Set aside.","Heat 1 tbsp oil in wok over high until smoking. Sear beef 1-2 min. Remove.","Add remaining oil. Add garlic, ginger. Stir 30s.","Add carrots and broccoli. Stir-fry 3 min. Add snap peas. Stir-fry 2 more min.","Return beef. Pour sauce. Toss 1 min. Serve over rice."]}
          ]
        },
        { dayName:"Wednesday", totalCalories:3200, totalProtein:198,
          meals:[
            {type:"breakfast",name:"Mass Gainer Smoothie",prepTime:5,calories:680,protein:48,carbs:88,fat:18,
             ingredients:[{item:"Vanilla protein powder",amount:"1.5 scoops (45g)"},{item:"Whole milk",amount:"1½ cups (360ml)"},{item:"Frozen banana",amount:"1 large"},{item:"Rolled oats",amount:"½ cup (45g)"},{item:"Peanut butter",amount:"2 tbsp"},{item:"Honey",amount:"1 tbsp"},{item:"Ice",amount:"½ cup"}],
             instructions:["Add milk to blender first.","Add oats, frozen banana, peanut butter, honey.","Add protein powder and ice.","Blend on high 45-60s until completely smooth.","Pour into a large glass and drink immediately."]},
            {type:"snack",name:"Hard-Boiled Eggs & Apple",prepTime:12,calories:300,protein:24,carbs:24,fat:10,
             ingredients:[{item:"Eggs",amount:"3 large"},{item:"Apple",amount:"1 medium"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Place eggs in saucepan. Cover with cold water by 1 inch.","Bring to boil. Reduce heat, cook 10 minutes.","Run under cold water 2 min. Peel. Season.","Eat with apple. Tip: boil 6-8 at start of week."]},
            {type:"lunch",name:"Grilled Chicken Caesar Salad with Bread",prepTime:20,calories:750,protein:58,carbs:54,fat:28,
             ingredients:[{item:"Chicken breast",amount:"7 oz (200g)"},{item:"Romaine lettuce, chopped",amount:"3 cups"},{item:"Parmesan cheese, shaved",amount:"¼ cup"},{item:"Whole grain toast",amount:"2 slices"},{item:"Olive oil",amount:"1 tbsp"},{item:"Garlic powder",amount:"½ tsp"},{item:"Caesar dressing",amount:"2 tbsp"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Pound chicken to even thickness. Season with garlic powder, salt, pepper, olive oil.","Cook in grill pan over medium-high 5-6 min/side until 165°F. Rest 3 min, slice.","Toss romaine with Caesar dressing.","Top with sliced chicken and Parmesan.","Serve with toasted bread."]},
            {type:"snack",name:"Peanut Butter & Banana",prepTime:2,calories:300,protein:10,carbs:38,fat:14,
             ingredients:[{item:"Banana",amount:"1 large"},{item:"Peanut butter",amount:"2 tbsp"}],
             instructions:["Peel banana. Eat with spoonfuls of peanut butter or slice and dip."]},
            {type:"dinner",name:"Baked Salmon with Quinoa & Asparagus",prepTime:25,calories:870,protein:58,carbs:68,fat:32,
             ingredients:[{item:"Salmon fillet",amount:"7 oz (200g)"},{item:"Quinoa (dry)",amount:"¾ cup"},{item:"Asparagus",amount:"1 bunch (~12 spears)"},{item:"Olive oil",amount:"2 tbsp"},{item:"Garlic",amount:"2 cloves, minced"},{item:"Lemon",amount:"1, sliced"},{item:"Dill (fresh or dried)",amount:"1 tsp"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Preheat oven to 400°F. Line sheet pan with foil.","Rinse quinoa. Cook in 1.5 cups water: boil, cover, simmer 15 min. Fluff.","Place salmon on pan. Drizzle with 1 tbsp oil, garlic, dill, salt, pepper. Add lemon slices.","Toss asparagus with remaining oil, salt, pepper. Place on same pan.","Bake everything 15-18 min until salmon flakes easily.","Serve salmon and asparagus over quinoa."]}
          ]
        },
        { dayName:"Thursday", totalCalories:3150, totalProtein:196,
          meals:[
            {type:"breakfast",name:"Egg & Veggie Breakfast Burrito",prepTime:12,calories:670,protein:42,carbs:58,fat:26,
             ingredients:[{item:"Eggs",amount:"4 large"},{item:"Whole wheat tortilla (large)",amount:"1"},{item:"Cheddar cheese, shredded",amount:"¼ cup"},{item:"Bell pepper",amount:"¼ cup, diced"},{item:"Spinach",amount:"1 cup"},{item:"Salsa",amount:"2 tbsp"},{item:"Olive oil",amount:"1 tsp"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Heat oil in skillet over medium. Sauté bell pepper 2 min.","Add spinach and cook until wilted, ~1 min.","Whisk eggs with salt and pepper. Pour over veggies. Scramble gently until just set.","Warm tortilla in dry pan 30s per side.","Spoon eggs onto tortilla. Top with cheese and salsa. Roll tightly and serve."]},
            {type:"snack",name:"Cottage Cheese with Honey & Walnuts",prepTime:2,calories:300,protein:26,carbs:18,fat:14,
             ingredients:[{item:"Cottage cheese (2% fat)",amount:"1 cup"},{item:"Walnuts",amount:"1 oz (28g)"},{item:"Honey",amount:"1 tsp"}],
             instructions:["Spoon cottage cheese into bowl.","Top with walnuts and honey. Eat immediately."]},
            {type:"lunch",name:"Ground Turkey Pasta",prepTime:22,calories:820,protein:58,carbs:92,fat:22,
             ingredients:[{item:"Lean ground turkey",amount:"6 oz (170g)"},{item:"Penne or rotini pasta",amount:"3 oz dry (85g)"},{item:"Marinara sauce (jarred)",amount:"½ cup"},{item:"Garlic",amount:"2 cloves, minced"},{item:"Cherry tomatoes",amount:"½ cup, halved"},{item:"Parmesan cheese",amount:"2 tbsp"},{item:"Olive oil",amount:"1 tbsp"},{item:"Italian seasoning",amount:"1 tsp"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Boil salted water. Cook pasta al dente. Reserve ¼ cup pasta water. Drain.","Heat olive oil, brown turkey 7-8 min. Add garlic, sauté 1 min.","Add marinara and tomatoes. Simmer 3 min.","Add pasta. Toss, adding pasta water to loosen if needed.","Season with Italian seasoning. Top with Parmesan."]},
            {type:"snack",name:"Apple with String Cheese",prepTime:1,calories:240,protein:14,carbs:28,fat:8,
             ingredients:[{item:"Apple",amount:"1 large"},{item:"String cheese",amount:"2 sticks"}],
             instructions:["Eat apple with string cheese."]},
            {type:"dinner",name:"Baked Chicken Thighs with Roasted Vegetables",prepTime:28,calories:880,protein:56,carbs:64,fat:36,
             ingredients:[{item:"Bone-in chicken thighs",amount:"3 medium"},{item:"Baby potatoes, halved",amount:"1½ cups"},{item:"Zucchini, sliced",amount:"1 medium"},{item:"Red onion, wedged",amount:"½"},{item:"Olive oil",amount:"2 tbsp"},{item:"Garlic powder",amount:"1 tsp"},{item:"Smoked paprika",amount:"1 tsp"},{item:"Dried thyme",amount:"½ tsp"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Preheat oven to 425°F.","Toss potatoes with 1 tbsp oil, half the seasonings. Spread on sheet pan. Roast 10 min.","Toss zucchini and onion with remaining oil and seasonings.","Season chicken generously. Add chicken and veggies to pan with potatoes.","Roast 20-22 min until chicken skin is crisp and internal temp is 175°F.","Rest 5 min before serving."]}
          ]
        },
        { dayName:"Friday", totalCalories:3220, totalProtein:205,
          meals:[
            {type:"breakfast",name:"Protein Pancakes with Berries",prepTime:15,calories:650,protein:48,carbs:70,fat:16,
             ingredients:[{item:"Rolled oats (blended to flour)",amount:"½ cup (45g)"},{item:"Vanilla protein powder",amount:"1 scoop (30g)"},{item:"Eggs",amount:"2 large"},{item:"Cottage cheese",amount:"½ cup"},{item:"Baking powder",amount:"½ tsp"},{item:"Vanilla extract",amount:"½ tsp"},{item:"Mixed berries",amount:"½ cup"},{item:"Maple syrup",amount:"1 tbsp"}],
             instructions:["Blend oats until flour-like.","Add protein powder, eggs, cottage cheese, baking powder, vanilla. Blend smooth.","Heat non-stick pan over medium. Spray with oil.","Pour ¼ cup batter per pancake. Cook until bubbles form, ~2-3 min. Flip and cook 2 more min.","Repeat. Makes ~4 pancakes. Top with berries and maple syrup."]},
            {type:"snack",name:"Chocolate Milk & Banana",prepTime:2,calories:330,protein:18,carbs:50,fat:6,
             ingredients:[{item:"Whole milk",amount:"2 cups (480ml)"},{item:"Chocolate milk powder",amount:"2 tbsp"},{item:"Banana",amount:"1 medium"}],
             instructions:["Mix chocolate powder into milk until dissolved.","Drink with banana."]},
            {type:"lunch",name:"Grilled Chicken & Hummus Wrap",prepTime:18,calories:760,protein:62,carbs:62,fat:24,
             ingredients:[{item:"Chicken breast",amount:"7 oz (200g)"},{item:"Whole wheat tortilla (large)",amount:"1"},{item:"Hummus",amount:"3 tbsp"},{item:"Romaine lettuce",amount:"2 leaves"},{item:"Cucumber, sliced",amount:"¼"},{item:"Cherry tomatoes, halved",amount:"¼ cup"},{item:"Feta cheese, crumbled",amount:"2 tbsp"},{item:"Olive oil",amount:"1 tbsp"},{item:"Garlic powder, salt, pepper",amount:"to taste"}],
             instructions:["Season chicken. Cook in grill pan with olive oil 5-6 min/side until 165°F. Rest, slice.","Warm tortilla. Spread hummus.","Layer lettuce, cucumber, tomatoes, feta, chicken. Roll tightly."]},
            {type:"snack",name:"Almonds & Greek Yogurt",prepTime:1,calories:280,protein:22,carbs:12,fat:16,
             ingredients:[{item:"Raw almonds",amount:"1 oz (28g)"},{item:"Greek yogurt (plain)",amount:"½ cup"}],
             instructions:["Combine in bowl or eat separately."]},
            {type:"dinner",name:"Shrimp Fried Rice",prepTime:20,calories:820,protein:55,carbs:82,fat:22,
             ingredients:[{item:"Shrimp (peeled, deveined)",amount:"8 oz (225g)"},{item:"Cooked white rice (cooled)",amount:"2 cups"},{item:"Eggs",amount:"2 large"},{item:"Frozen peas & carrots mix",amount:"½ cup"},{item:"Garlic",amount:"2 cloves, minced"},{item:"Soy sauce (low sodium)",amount:"2 tbsp"},{item:"Sesame oil",amount:"1 tsp"},{item:"Vegetable oil",amount:"2 tbsp"},{item:"Green onion",amount:"3 stalks, sliced"}],
             instructions:["Pat shrimp dry. Season with salt and pepper.","Heat 1 tbsp oil in wok over high. Cook shrimp 1 min/side until pink. Remove.","Add remaining oil. Add garlic, 30s. Add peas and carrots, stir-fry 2 min.","Push veggies aside. Crack eggs in. Scramble until just set, then mix with veggies.","Add rice. Break up clumps. Stir-fry 2-3 min until crispy.","Return shrimp. Add soy sauce and sesame oil. Toss well. Garnish with green onion."]}
          ]
        },
        { dayName:"Saturday", totalCalories:3200, totalProtein:200,
          meals:[
            {type:"breakfast",name:"Steak & Egg Hash",prepTime:18,calories:720,protein:58,carbs:38,fat:34,
             ingredients:[{item:"Sirloin steak",amount:"5 oz (140g)"},{item:"Eggs",amount:"2 large"},{item:"Baby potatoes, diced small",amount:"1 cup"},{item:"Bell pepper, diced",amount:"¼ cup"},{item:"Garlic",amount:"1 clove, minced"},{item:"Olive oil",amount:"2 tbsp"},{item:"Paprika, salt, pepper",amount:"to taste"}],
             instructions:["Microwave diced potatoes with 1 tbsp water, covered, 4 min.","Heat 1 tbsp oil in cast iron over medium-high. Add potatoes and pepper. Cook 5-6 min until golden. Season.","Season steak, sear in another pan with remaining oil — 2-3 min/side for medium. Rest and slice.","Push potatoes aside. Crack eggs into pan. Cook sunny-side up.","Plate potatoes and eggs with sliced steak."]},
            {type:"snack",name:"Protein Shake with Milk",prepTime:2,calories:320,protein:40,carbs:22,fat:8,
             ingredients:[{item:"Protein powder (vanilla or chocolate)",amount:"2 scoops (60g)"},{item:"Whole milk",amount:"1½ cups (360ml)"}],
             instructions:["Add milk to shaker. Add protein powder. Shake 20-30s. Drink immediately."]},
            {type:"lunch",name:"Steak Rice Bowl",prepTime:22,calories:810,protein:55,carbs:72,fat:28,
             ingredients:[{item:"Sirloin steak",amount:"6 oz (170g)"},{item:"Cooked white or brown rice",amount:"1½ cups"},{item:"Avocado",amount:"½"},{item:"Canned black beans, drained",amount:"¼ cup"},{item:"Corn (canned or frozen)",amount:"¼ cup"},{item:"Salsa",amount:"3 tbsp"},{item:"Olive oil",amount:"1 tbsp"},{item:"Cumin, garlic powder, salt",amount:"to taste"}],
             instructions:["Season steak with cumin, garlic powder, salt, pepper.","Sear in skillet with oil over high heat 3-4 min/side for medium. Rest 5 min, slice.","Warm black beans and corn with cumin and salt.","Build bowl: rice, beans & corn, sliced steak, avocado, salsa."]},
            {type:"snack",name:"Mixed Nuts & Dried Fruit",prepTime:1,calories:280,protein:8,carbs:30,fat:16,
             ingredients:[{item:"Mixed nuts (almonds, cashews, walnuts)",amount:"1.5 oz (42g)"},{item:"Dried cranberries or raisins",amount:"2 tbsp"}],
             instructions:["Combine in a small bag or bowl. Eat as trail mix."]},
            {type:"dinner",name:"Ground Turkey Tacos",prepTime:18,calories:820,protein:52,carbs:78,fat:28,
             ingredients:[{item:"Lean ground turkey",amount:"8 oz (225g)"},{item:"Corn tortillas (small)",amount:"4"},{item:"Taco seasoning",amount:"1 tbsp"},{item:"Avocado",amount:"½"},{item:"Shredded cabbage",amount:"1 cup"},{item:"Salsa or pico de gallo",amount:"¼ cup"},{item:"Greek yogurt (as sour cream)",amount:"2 tbsp"},{item:"Lime",amount:"1"},{item:"Olive oil",amount:"1 tsp"}],
             instructions:["Heat oil in skillet. Cook turkey 7-8 min, breaking apart.","Add taco seasoning and 2 tbsp water. Cook 2 more min.","Warm tortillas in dry skillet 30s/side.","Dice avocado, season with lime juice and salt.","Assemble: turkey, cabbage, avocado, salsa, yogurt. Squeeze lime over top."]}
          ]
        },
        { dayName:"Sunday", totalCalories:3180, totalProtein:198,
          meals:[
            {type:"breakfast",name:"Veggie & Cheese Omelette",prepTime:12,calories:620,protein:44,carbs:18,fat:42,
             ingredients:[{item:"Eggs",amount:"4 large"},{item:"Cheddar or Swiss cheese, shredded",amount:"¼ cup"},{item:"Spinach",amount:"1 cup"},{item:"Mushrooms, sliced",amount:"½ cup"},{item:"Cherry tomatoes, halved",amount:"¼ cup"},{item:"Whole grain toast",amount:"2 slices"},{item:"Butter",amount:"1 tsp"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Whisk eggs with salt and pepper.","Melt butter in non-stick skillet over medium. Sauté mushrooms 3 min, add spinach and tomatoes, cook 1 min. Remove.","Reduce heat to medium-low. Pour eggs in. Swirl to coat.","When edges set, add veggies to one half. Add cheese.","Fold omelette in half. Cook 1 more min. Slide onto plate. Serve with toast."]},
            {type:"snack",name:"Edamame with Sea Salt",prepTime:5,calories:260,protein:22,carbs:18,fat:8,
             ingredients:[{item:"Frozen edamame (in shells)",amount:"2 cups"},{item:"Sea salt",amount:"to taste"}],
             instructions:["Microwave edamame per package (~4-5 min)","Drain. Sprinkle with sea salt. Pop beans from shell and eat."]},
            {type:"lunch",name:"Chicken & Vegetable Soup with Bread",prepTime:25,calories:720,protein:54,carbs:60,fat:18,
             ingredients:[{item:"Chicken breast, diced",amount:"7 oz (200g)"},{item:"Chicken broth (low sodium)",amount:"4 cups"},{item:"Carrots, sliced",amount:"2 medium"},{item:"Celery, sliced",amount:"2 stalks"},{item:"Garlic",amount:"3 cloves, minced"},{item:"Egg noodles or small pasta",amount:"1 cup dry"},{item:"Olive oil",amount:"1 tbsp"},{item:"Thyme & parsley",amount:"½ tsp each"},{item:"Whole grain bread",amount:"2 slices"},{item:"Salt & pepper",amount:"to taste"}],
             instructions:["Heat oil in large pot over medium-high. Add garlic, carrots, celery. Sauté 3-4 min.","Add diced chicken. Cook 4 min until white on outside.","Pour in broth. Add thyme and parsley. Bring to boil.","Add noodles. Reduce heat. Simmer 10 min until cooked.","Season. Serve hot with bread."]},
            {type:"snack",name:"Peanut Butter Rice Cakes",prepTime:2,calories:280,protein:10,carbs:36,fat:12,
             ingredients:[{item:"Rice cakes",amount:"2"},{item:"Peanut butter",amount:"2 tbsp"}],
             instructions:["Spread peanut butter on each rice cake. Eat immediately."]},
            {type:"dinner",name:"Baked Cod with Garlic Rice & Green Beans",prepTime:25,calories:820,protein:62,carbs:76,fat:18,
             ingredients:[{item:"Cod fillet",amount:"8 oz (225g)"},{item:"White rice (dry)",amount:"¾ cup"},{item:"Green beans",amount:"2 cups"},{item:"Garlic",amount:"3 cloves, minced"},{item:"Olive oil",amount:"2 tbsp"},{item:"Lemon",amount:"1"},{item:"Butter",amount:"1 tbsp"},{item:"Paprika, salt, pepper",amount:"to taste"}],
             instructions:["Preheat oven to 400°F.","Cook rice in 1.5 cups salted water — boil, cover, simmer 15 min.","Pat cod dry. Place on foil-lined dish. Drizzle with 1 tbsp oil, paprika, half the garlic, salt, pepper.","Toss green beans with remaining oil, garlic, salt, pepper. Spread on sheet pan.","Roast both 15-18 min until cod flakes easily.","Stir butter into rice. Squeeze lemon over cod and beans. Serve."]}
          ]
        }
      ]
    }
  };
}

// ─── Boot ─────────────────────────────────────────────────────────────────────
init();
