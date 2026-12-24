import { Route, Switch } from 'wouter-preact';
import { KifuPage } from '../pages/KifuPage.tsx';
import { LessonPage } from './LessonPage.tsx';
import { ModulePage } from './ModulePage.tsx';
import { OpeningPage } from './OpeningPage.tsx';
import { TheoryPage } from './TheoryPage.tsx';
import './learn.css';

/** 学习 tab 里面的各页，用到才下载 */
export function LearnPages() {
  return (
    <Switch>
      <Route path="/learn/basics"><ModulePage which="basics" /></Route>
      <Route path="/learn/book"><ModulePage which="book" /></Route>
      <Route path="/learn/c/:id">{(p: { id: string }) => <LessonPage id={p.id} />}</Route>
      <Route path="/learn/o/:id">{(p: { id: string }) => <OpeningPage id={p.id} />}</Route>
      <Route path="/learn/t" component={TheoryPage} />
      <Route path="/learn/kifu"><KifuPage /></Route>
      <Route path="/learn/kifu/:id">{(p: { id: string }) => <KifuPage id={p.id} />}</Route>
    </Switch>
  );
}
