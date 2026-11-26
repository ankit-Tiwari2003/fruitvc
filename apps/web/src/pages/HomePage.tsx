import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, createRoom, getStatus, type AppStatus } from "../api/roomsApi";

export function HomePage() {
  const navigate = useNavigate();
  const [joinCode, setJoinCode] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);

  // Ask the server up front whether the app is open, so the buttons and a notice
  // can say so instead of failing after a click. If this fails, assume open.
  useEffect(() => {
    getStatus().then(setStatus).catch(() => undefined);
  }, []);
  const closed = status !== null && !status.open;
  const creationPaused = status !== null && status.open && !status.allowNewRooms;

  async function handleCreateRoom() {
    setIsCreating(true);
    setError(null);
    try {
      const { roomId } = await createRoom();
      navigate(`/room/${roomId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "app_disabled") {
        setStatus({ open: false, allowNewRooms: false, message: err.detail ?? "" });
      } else if (err instanceof ApiError && err.code === "new_rooms_disabled") {
        setStatus({ open: true, allowNewRooms: false, message: err.detail ?? "" });
      } else {
        setError("Could not create a room. Try again.");
      }
    } finally {
      setIsCreating(false);
    }
  }

  function handleJoinRoom(e: React.FormEvent) {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) {
      setError("Enter a valid room code.");
      return;
    }
    navigate(`/room/${code}`);
  }

  return (
    <div className="home">
      <div className="card">
        <h1>🍉 FruitVC</h1>
        <p className="muted">Anonymous, instant voice chat for gaming. No accounts.</p>

        {closed && (
          <div className="notice notice--bad" role="status">
            <strong>FruitVC is closed right now.</strong>
            {status?.message && <span>{status.message}</span>}
          </div>
        )}
        {creationPaused && (
          <div className="notice" role="status">
            <strong>Creating new rooms is paused.</strong>
            <span>{status?.message || "You can still join a room that already exists."}</span>
          </div>
        )}

        <button className="btn btn-primary btn-block" onClick={handleCreateRoom} disabled={isCreating || closed || creationPaused}>
          {isCreating ? "Creating…" : "Create Room"}
        </button>

        <div className="divider">or</div>

        <form className="join-form" onSubmit={handleJoinRoom}>
          <input
            className="input"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            placeholder="Room code"
            maxLength={8}
          />
          <button className="btn btn-secondary" type="submit" disabled={closed}>
            Join
          </button>
        </form>

        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
