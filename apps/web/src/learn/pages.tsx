import { Route, Switch } from 'wouter-preact';
import { KifuPage } from '../pages/KifuPage.tsx';
import { LessonPage } from './LessonPage.tsx';
import { ModulePage } from './ModulePage.tsx';
import { OpeningPage } from './OpeningPage.tsx';
import { StarterPage } from './StarterPage.tsx';
import { StepPage } from './StepPage.tsx';
import { ShelfFourPage, ShelfOpeningPage, ShelfPage } from './ShelfPages.tsx';
import { TheoryPage } from './TheoryPage.tsx';
import './learn.css';

/** 学习 tab 里面的各页，用到才下载 */
export function LearnPages() {
  return (
    <Switch>
      <Route path="/learn/basics" component={ModulePage} />
      <Route path="/learn/starter" component={StarterPage} />
      <Route path="/learn/starter/:t">{(p: { t: string }) => <StepPage starter title={decodeURIComponent(p.t)} />}</Route>
      <Route path="/learn/book/:o/:f/:at">{(p: { o: string; at: string }) => <StepPage code={p.o} at={p.at} />}</Route>
      <Route path="/learn/book" component={ShelfPage} />
      <Route path="/learn/book/:o">{(p: { o: string }) => <ShelfOpeningPage code={p.o} />}</Route>
      <Route path="/learn/book/:o/:f">{(p: { o: string; f: string }) => <ShelfFourPage code={p.o} name={decodeURIComponent(p.f)} />}</Route>
      <Route path="/learn/c/:id">{(p: { id: string }) => <LessonPage id={p.id} />}</Route>
      <Route path="/learn/o/:id">{(p: { id: string }) => <OpeningPage id={p.id} />}</Route>
      <Route path="/learn/t" component={TheoryPage} />
      <Route path="/learn/kifu"><KifuPage /></Route>
      <Route path="/learn/kifu/:id">{(p: { id: string }) => <KifuPage id={p.id} />}</Route>
    </Switch>
  );
}
