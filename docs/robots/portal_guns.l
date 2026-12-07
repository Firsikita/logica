# Восстанавливает память робота: известную карту, посещённые точки, предыдущую цель и текущее состояние навигации.
@Ground(State);
State(robot_name) = Coalesce(TryCast(saved, schema), schema) :-
  Memory(robot_name:, memory: saved),
  schema = {step: 0, phase: "", side: "", waypoint: "", last_target: "", last_range: 0.0,
            stall: 0, recover_ticks: 0, blocked: "", blocked_ticks: 0,
            near: "", recent: "", recent_ticks: 0,
            cross_count: 0, frontier_epoch: 0,
            visits: [], edges: [], distances: [], frontiers: []},
  schema ~ {step: Num, phase: Str, side: Str, waypoint: Str, last_target: Str,
            last_range: Num, stall: Num, recover_ticks: Num,
            blocked: Str, blocked_ticks: Num, near: Str,
            recent: Str, recent_ticks: Num,
            cross_count: Num, frontier_epoch: Num,
            visits: [{label: Str, count: Num}],
            edges: [{u: Str, v: Str, d: Num}],
            distances: [{label: Str, d: Num}],
            frontiers: [{label: Str, d: Num}]};

# Предполагает, на какой стороне карты находится робот, по видимым порталам.
@Ground(ObservedPortalSide);
ObservedPortalSide(robot_name) = Coalesce(
  AnyValue{"orange" :- Sensor(robot_name:,sensor:),
    sight in sensor.landmarks, sight.label == "OrangeGate"},
  AnyValue{"blue" :- Sensor(robot_name:,sensor:),
    sight in sensor.landmarks, sight.label == "BlueGate"},
  ""
) :- Sensor(robot_name:);

# Определяет текущую сторону карты с учётом предыдущих переходов через порталы и сохранённой памяти.
@Ground(EffectiveSide);
EffectiveSide(robot_name) = (
  if sensor.self.portal_cross_count > 0 then sensor.self.last_portal_exit
  else if ObservedPortalSide(robot_name) != "" then ObservedPortalSide(robot_name)
  else state.side
) :- Sensor(robot_name:,sensor:), state = State(robot_name);


# Построение карты местности


# Извлекает ранее обнаруженные связи между ориентирами из памяти.
@Ground(StoredEdge);
StoredEdge(robot_name,u,v) Min= e.d :-
  state = State(robot_name), e in state.edges,
  u = e.u, v = e.v;

# Обнаруживает возможные новые связи между видимыми ориентирами и оценивает их длину.
# В отличие от уровня 14 подвижные роботы не могут быть вершинами графа.
@Ground(ObservedEdge);
ObservedEdge(robot_name,u,v) Min= distance :-
  Sensor(robot_name:, sensor:),
  anchor in sensor.landmarks,
  anchor.object != "robot",
  anchor.distance < 26,
  neighbor in sensor.landmarks,
  neighbor.object != "robot",
  neighbor.distance < 220,
  anchor.label != neighbor.label,
  distance = Sqrt(anchor.distance*anchor.distance +
      neighbor.distance*neighbor.distance -
      2*anchor.distance*neighbor.distance*Cos(anchor.angle-neighbor.angle)),
  distance > 8,
  distance < 225,
  u = (if anchor.label < neighbor.label then anchor.label else neighbor.label),
  v = (if anchor.label < neighbor.label then neighbor.label else anchor.label);

# Объединяет ранее известные и только что обнаруженные связи в общую карту.
@Ground(KnownEdge);
KnownEdge(robot_name,u,v) Min= d :-
  StoredEdge(robot_name,u,v) == d |
  ObservedEdge(robot_name,u,v) == d;

# Представляет итоговую карту как двунаправленный граф, по которому можно искать маршруты.
@Ground(Graph);
Graph(robot_name,u,v) = d :- KnownEdge(robot_name,u,v) == d;
Graph(robot_name,u,v) = d :- KnownEdge(robot_name,v,u) == d;


# Учёт посещений.


# Определяет ориентир, непосредственно рядом с которым сейчас находится робот.
@Ground(TouchedMarker);
TouchedMarker(robot_name) = Coalesce(
  AnyValue{label :- Sensor(robot_name:,sensor:),
    sight in sensor.landmarks,
    sight.object != "zone", sight.object != "portal",
    sight.distance < 11,
    label = sight.label},
  ""
) :- Sensor(robot_name:);

# Получает из памяти историю количества посещений каждого ориентира.
@Ground(StoredVisit);
StoredVisit(robot_name,label) Max= count :-
  state = State(robot_name), v in state.visits,
  label = v.label, count = v.count;

# Формирует множество всех известных ориентиров, для которых необходимо учитывать посещения.
@Ground(VisitLabel);
VisitLabel(robot_name,label) distinct :-
  StoredVisit(robot_name,label) == previous |
  (Sensor(robot_name:,sensor:), sight in sensor.landmarks,
   sight.object != "robot",
   label = sight.label);

# Определяет текущее число посещений ориентира, используя ноль для новых объектов.
@Ground(VisitValue);
VisitValue(robot_name,label) Max= count :-
  StoredVisit(robot_name,label) == count |
  (VisitLabel(robot_name,label), count = 0);

# Обновляет счётчики, учитывая новые прибытия к маячкам.
@Ground(NewVisits);
NewVisits(robot_name,label) Max= count :-
  VisitValue(robot_name,label) == count;
NewVisits(robot_name,label) Max= count :-
  VisitValue(robot_name,label) == previous,
  Sensor(robot_name:,sensor:), state = State(robot_name),
  sight in sensor.landmarks,
  sight.label == label,
  sight.object == "beacon",
  sight.distance < 11,
  state.near != label,
  count = previous + 1;


# Поиск маршрута к цели


# Восстанавливает ранее рассчитанные расстояния от ориентиров до цели, если задача не изменилась.
@Ground(StoredDistance);
StoredDistance(robot_name,label) Min= dist :-
  Sensor(robot_name:,sensor:), state = State(robot_name),
  state.phase == Phase(robot_name),
  d in state.distances, label = d.label, dist = d.d;

# Постепенно распространяет расстояния по графу, уточняя кратчайшие известные пути к цели.
@Ground(NewDistance);
NewDistance(robot_name,label) Min= distance :-
  GoalSource(robot_name,label), distance = 0.0 |
  StoredDistance(robot_name,label) == distance |
  (StoredDistance(robot_name,neighbor) == d,
   Graph(robot_name,neighbor,label) == edge,
   distance = d + edge);


# Исследование неизвестной территории.


# Определяет ещё не посещённые навигационные маячки — потенциальные направления исследования.
@Ground(FrontierSource);
FrontierSource(robot_name,label) :-
  VisitValue(robot_name,label) == 0,
  Like(label,"N%");

# Обнаруживает достижение ранее неисследованного маячка, после которого карту исследования нужно обновить.
@Ground(FrontierBump);
FrontierBump(robot_name) = Coalesce(
  AnyValue{1 :- State(robot_name) == state,
    Sensor(robot_name:,sensor:),
    sight in sensor.landmarks,
    sight.object == "beacon", sight.distance < 11,
    label = sight.label,
    VisitValue(robot_name,label) == 0},
  0
) :- Sensor(robot_name:);

# Отслеживает версию карты неисследованных областей, чтобы не использовать устаревшие оценки.
@Ground(FrontierEpoch);
FrontierEpoch(robot_name) = state.frontier_epoch + FrontierBump(robot_name) :-
  state = State(robot_name);

# Восстанавливает ранее вычисленные расстояния до неисследованных ориентиров, если они ещё актуальны.
@Ground(StoredFrontierDistance);
StoredFrontierDistance(robot_name,label) Min= dist :-
  state = State(robot_name),
  state.frontier_epoch == FrontierEpoch(robot_name),
  d in state.frontiers, label=d.label, dist=d.d,
  (dist > 0.001 | VisitValue(robot_name,label) == 0);

# Вычисляет расстояния по графу до ближайших неисследованных участков.
@Ground(NewFrontierDistance);
NewFrontierDistance(robot_name,label) Min= distance :-
  FrontierSource(robot_name,label), distance=0.0 |
  StoredFrontierDistance(robot_name,label)==distance |
  (StoredFrontierDistance(robot_name,neighbor)==d,
   Graph(robot_name,neighbor,label)==edge,
   distance=d+edge);

# Выбирает следующий ориентир на известном маршруте к неисследованной территории.
@Ground(ExploreRoute);
ExploreRoute(robot_name) ArgMin= sight -> score :-
  Sensor(robot_name:,sensor:), state=State(robot_name),
  sight in sensor.landmarks,
  sight.object == "beacon", sight.distance > 11,
  sight.label != sensor.self.navigation_blocked_target,
  (state.blocked_ticks == 0 | sight.label != state.blocked),
  (state.recent_ticks == 0 | sight.label != state.recent),
  NewFrontierDistance(robot_name,sight.label) == d,
  score=sight.distance+d;



# Выбор и удержание направления


# Собирает все допустимые текущие цели миссии в одно множество.
@Ground(GoalNames);
GoalNames(robot_name) Set= label :- GoalSource(robot_name,label);

# Проверяет, является ли конкретный объект одной из текущих целей миссии.
GoalMatch(robot_name,label) = label in GoalNames(robot_name);

# Определяет, достиг ли робот выбранного промежуточного ориентира.
@Ground(Arrived);
Arrived(robot_name) = Coalesce(
  AnyValue{sight.label :-
    Sensor(robot_name:,sensor:), state = State(robot_name),
    sight in sensor.landmarks,
    sight.label == state.waypoint,
    sight.object != "portal", sight.object != "zone",
    !GoalMatch(robot_name,sight.label),
    sight.distance < 10},
  ""
) :- Sensor(robot_name:);

# Сохраняет уже выбранный ориентир, пока движение к нему остаётся допустимым.
@Ground(HeldCandidate);
HeldCandidate(robot_name) = sight :-
  Sensor(robot_name:,sensor:), state = State(robot_name),
  state.phase == Phase(robot_name),
  sight in sensor.landmarks,
  sight.label == state.waypoint,
  sight.label != sensor.self.navigation_blocked_target,
  (sight.object == "beacon" | GoalMatch(robot_name,sight.label)),
  sight.label != Arrived(robot_name),
  (sight.label != state.blocked | state.blocked_ticks == 0);

# Позволяет направиться непосредственно к видимой цели миссии, минуя промежуточные маячки.
@Ground(DirectGoal);
DirectGoal(robot_name) ArgMin= sight -> sight.distance :-
  Sensor(robot_name:,sensor:),
  sight in sensor.landmarks,
  sight.label != sensor.self.navigation_blocked_target,
  GoalSource(robot_name,sight.label);

# Оценивает стоимость движения через каждый подходящий видимый ориентир с учётом оставшегося пути.
@Ground(RouteOption);
RouteOption(robot_name,sight) = score :-
  Sensor(robot_name:,sensor:), state = State(robot_name),
  sight in sensor.landmarks,
  sight.label != sensor.self.navigation_blocked_target,
  (sight.distance > 11 | GoalSource(robot_name,sight.label) | sight.object == "portal"),
  (sight.label != Arrived(robot_name)),
  (sight.object == "beacon" | GoalMatch(robot_name,sight.label)),
  (state.blocked_ticks == 0 | sight.label != state.blocked),
  (state.recent_ticks == 0 | sight.label != state.recent |
   GoalSource(robot_name,sight.label) | sight.object == "portal"),
  NewDistance(robot_name,sight.label) == remaining,
  score = remaining + sight.distance -
    (if GoalMatch(robot_name,sight.label) then 26.0 else 0.0);

# Выбирает наиболее выгодный следующий ориентир среди вариантов с рассчитанными маршрутами.
@Ground(RouteCandidate);
RouteCandidate(robot_name) ArgMin= sight -> score :-
  RouteOption(robot_name,sight) == score;

# Резервная стратегия: выбирает перспективный видимый маячок, штрафуя уже посещённые точки.
@Ground(ExploreCandidate);
ExploreCandidate(robot_name) ArgMin= sight -> score :-
  Sensor(robot_name:,sensor:), state = State(robot_name),
  sight in sensor.landmarks,
  sight.distance > 11,
  sight.label != sensor.self.navigation_blocked_target,
  (sight.object == "beacon" | GoalMatch(robot_name,sight.label)),
  (state.blocked_ticks == 0 | sight.label != state.blocked),
  (state.recent_ticks == 0 | sight.label != state.recent),
  VisitValue(robot_name,sight.label) == visits,
  score = visits*140.0 + sight.distance*0.5;

# Объединяет все стратегии навигации по приоритету и определяет единственный следующий ориентир.
@Ground(NextStep);
NextStep(robot_name) = Coalesce(
  AnyValue{choice :- HeldCandidate(robot_name) == choice},
  AnyValue{choice :- DirectGoal(robot_name) == choice},
  AnyValue{choice :- RouteCandidate(robot_name) == choice},
  Coalesce(AnyValue{choice :- ExploreRoute(robot_name) == choice},
           AnyValue{choice :- ExploreCandidate(robot_name) == choice})
) :- Sensor(robot_name:);

# Формирует обновлённую память после очередного решения: сохраняет новые наблюдения, маршруты и состояние робота.
@Ground(NewMemory);
NewMemory(robot_name) = {
  step: state.step + 1,
  phase: Phase(robot_name),
  side: EffectiveSide(robot_name),
  waypoint: (if next is null then "" else next.label),
  last_target: (if next is null then "" else next.label),
  last_range: (if next is null then 0.0 else next.distance),
  stall: (if next is not null && next.label == state.last_target &&
            state.phase == Phase(robot_name) &&
            Abs(next.angle) < 0.42 &&
            next.distance > state.last_range - 0.28 &&
            next.distance > 30
          then state.stall + 1 else 0),
  recover_ticks: (if state.stall > 14 then 20
                  else (if state.recover_ticks > 0 then state.recover_ticks-1 else 0)),
  blocked: (if state.stall > 14 then state.waypoint else state.blocked),
  blocked_ticks: (if state.stall > 14 then 110
                  else (if state.blocked_ticks > 0 then state.blocked_ticks-1 else 0)),
  near: TouchedMarker(robot_name),
  recent: (if Arrived(robot_name) != "" then Arrived(robot_name) else state.recent),
  recent_ticks: (if Arrived(robot_name) != "" then 100
                 else (if state.recent_ticks > 0 then state.recent_ticks-1 else 0)),
  frontier_epoch: FrontierEpoch(robot_name),
  cross_count: sensor.self.portal_cross_count,
  visits: List{{label: label, count: NewVisits(robot_name,label)} :-
               VisitLabel(robot_name,label)},
  edges: List{{u: u, v: v, d: d} :- KnownEdge(robot_name,u,v) == d},
  distances: List{{label: label, d: d} :- NewDistance(robot_name,label) == d},
  frontiers: List{{label: label, d: d} :- NewFrontierDistance(robot_name,label) == d}
} :-
  Sensor(robot_name:,sensor:),
  state = State(robot_name),
  next = NextStep(robot_name);


# Управление движением.


# Преобразует выбранный ориентир в команду движения, передавая цель покадровому контроллеру.
Steer(angle,range,target) = {left_engine: speed-turn,
                       right_engine: speed+turn, shoot_portal: 0,
                       target_label: target, navigation_mode: "track"} :-
  turn = (if angle > 1.15 then 0.11 else
          (if angle < -1.15 then -0.11 else angle*0.09)),
  speed = (if Abs(angle) > 0.38 then 0.0 else
           (if range < 24 then 0.12 else
            (if range < 48 then 0.30 else
             (if range < 95 then 0.50 else 0.70))));

# Обеспечивает резервное движение и обход препятствий, когда подходящий ориентир не найден.
Wander(sensor) = {
  left_engine: (if sensor.forward_distance < 33 then -0.25 else 0.15),
  right_engine: (if sensor.forward_distance < 33 then 0.85 else 0.65),
  shoot_portal: 0, target_label: "", navigation_mode: "wander"
};

# Определяет манёвр выхода из застревания.
Recover() = {left_engine: -0.22, right_engine: 0.06, shoot_portal: 0, target_label: "", navigation_mode: "manual"};

# Формирует команду полной остановки.
Stop() = {left_engine: 0.0, right_engine: 0.0, shoot_portal: 0, target_label: "", navigation_mode: "manual"};


# Логика выполнения миссии


# Определяет задачу робота по типу его пушки, состоянию порталов и расположению.
@Ground(Phase);
Phase(robot_name) = (
  if gun == "blue" && sensor.self.own_portal_exists == false then "Gamma"
  else if gun == "orange" && sensor.self.own_portal_exists == false then "Finish"
  else if gun == "" && sensor.mission.portal_pair_active == false then "WaitForPair"
  else if gun != "orange" && EffectiveSide(robot_name) != "orange" &&
          sensor.self.in_goal_zone == false then "BlueGate"
  else "Finish"
) :- Sensor(robot_name:,sensor:), gun = sensor.self.portal_gun_color;

# Преобразует текущую фазу в единственную цель: Gamma, Finish, BlueGate или WaitForPair.
@Ground(GoalSource);
GoalSource(robot_name,label) :- label = Phase(robot_name);

# Определяет расстояние до текущей цели размещения портала — Gamma для Alpha или Finish для Beta.
@Ground(ObservedMissionDistance);
ObservedMissionDistance(robot_name) = Coalesce(
  AnyValue{sight.distance :- Sensor(robot_name:,sensor:),
    sight in sensor.landmarks, sight.label == Phase(robot_name)}, 999.0
) :- Sensor(robot_name:);

# Проверяет, подходит ли стена впереди для размещения портала рядом с целью, используя относительные расстояния и углы.
@Ground(LocalWall);
LocalWall(robot_name) = Coalesce(
  AnyValue{1 :- Sensor(robot_name:,sensor:),
    sight in sensor.landmarks, sight.label == Phase(robot_name),
    sensor.forward_object == "wall",
    sensor.forward_distance > 36,
    sensor.forward_distance < 135,
    d2 = sight.distance*sight.distance +
         sensor.forward_distance*sensor.forward_distance -
         2*sight.distance*sensor.forward_distance*Cos(sight.angle),
    d2 < 110*110},
  0
) :- Sensor(robot_name:);

# Проверяет, нужно ли роботу создать портал своего цвета.
@Ground(ShotRequired);
ShotRequired(robot_name) = (
  sensor.self.portal_gun_color != "" &&
  sensor.self.own_portal_exists == false
) :- Sensor(robot_name:,sensor:);

# Определяет, достаточно ли близко робот подошёл к нужному месту, чтобы начать поиск стены для портала.
@Ground(AtPlacementRegion);
AtPlacementRegion(robot_name) = (
  ShotRequired(robot_name) == true &&
  ObservedMissionDistance(robot_name) < 86
) :- Sensor(robot_name:,sensor:);

# Формирует команды каждого робота, учитывая навигацию, стрельбу, ожидание и остановку в Finish.
Robot(robot_name:, desire:, memory: ToString(NewMemory(robot_name))) :-
  Sensor(robot_name:,sensor:),
  state = State(robot_name),
  next = NextStep(robot_name),
  travel = (if next is null then Wander(sensor)
            else Steer(next.angle,next.distance,next.label)),
  desire = (
    if AtPlacementRegion(robot_name) == true then
      {left_engine: -0.075, right_engine: 0.075,
       shoot_portal: (if LocalWall(robot_name) == 1 && state.step % 2 == 0
                      then 1 else 0),
       target_label: "", navigation_mode: "manual"}
    else if sensor.self.portal_gun_color == "" &&
            sensor.mission.portal_pair_active == false then Stop()
    else if sensor.self.in_goal_zone == true &&
            ShotRequired(robot_name) == false then Stop()
    else travel
  );
