import { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Landing from './pages/Landing';
import Intelligence from './pages/Intelligence';
import Submission from './pages/Submission';
import Blueprint from './pages/Blueprint';
import Deployments from './pages/Deployments';
import SignUp from './pages/SignUp';
import Login from './pages/Login';
import SmoothScroll from './components/ui/SmoothScroll';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function App() {
  return (
    <Router>
      <ScrollToTop />
      <SmoothScroll>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/submission" element={<Submission />} />
          <Route path="/intelligence" element={<Intelligence />} />
          <Route path="/blueprint" element={<Blueprint />} />
          <Route path="/deployments" element={<Deployments />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/login" element={<Login />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </SmoothScroll>
    </Router>
  );
}

export default App;
