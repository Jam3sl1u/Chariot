/** Every design, in gallery order. `from` marks the combined ones. */
export interface Entry { id: string; name: string; idea: string; made: string[]; from?: string[]; color: string }
export const DESIGNS: Entry[] = [
  { id: 'window', name: 'Window', color: '#c9cdc9', idea: 'The week is a stained-glass window. Every rider is a pane, colored by the car they ride in, and the light falls through onto the page.', made: ['three.js', 'a custom glass shader'] },
  { id: 'pegs', name: 'Pegs', color: '#f6a5b9', idea: 'Seating people is a board game. Pick up a peg, drop it in a toy car, and the seat is theirs.', made: ['three.js', 'react-three-fiber', 'drei'] },
  { id: 'overhead', name: 'Overhead', color: '#1f5a4a', idea: 'Cars are freeway guide signs at dusk. Your pointer is the headlight that makes the lettering shine.', made: ['three.js', 'postprocessing', 'GSAP', 'a canvas dot matrix'] },
  { id: 'marine', name: 'Marine layer', color: '#b9c8cd', idea: 'The whole app is written in sentences, over coastal hills. The morning fog lifts as people get seats.', made: ['three.js', 'a raymarched fog shader', 'Motion'] },
  { id: 'keys', name: 'Key rack', color: '#d6de57', idea: 'Every car is a set of motel keys. Tags hang in pickup order, swing when touched, and can be thrown to another hook.', made: ['matter-js physics', 'Motion'] },
  { id: 'rose', name: 'Rose', color: '#17257d', from: ['window', 'marine'], idea: 'A rose window you turn like a wheel. Each petal is a car, and the morning outside clears as it fills.', made: ['three.js', 'glass and fog shaders', 'GSAP'] },
  { id: 'lane', name: 'Carpool lane', color: '#8fd0f5', from: ['pegs', 'overhead'], idea: 'Each route is a lane, laid out by real distance. Press play to watch Sunday morning happen.', made: ['three.js', 'react-three-fiber', 'GSAP timeline'] },
  { id: 'suncatcher', name: 'Suncatcher', color: '#f5b48a', from: ['window', 'keys', 'marine'], idea: 'A hanging glass mobile. Cars balance each other, so an uneven week visibly tilts.', made: ['three.js', 'pendulum physics', 'Motion'] },
];
